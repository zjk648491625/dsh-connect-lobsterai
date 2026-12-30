// Image input through the LobsterAI adapter: the host's durable attachment
// service reaches PiAiAdapter lazily, multimodal models send image parts
// upstream (through the compat layer), text-only models reject them, and
// history/tool-result images survive replay. Localhost only.
import { createServer } from "node:http";

import { createLobsterAdapter, toPiModel } from "../lib/adapter.js";

let passed = 0, failed = 0;
const check = (name, cond, detail) => {
	if (cond) { passed += 1; console.log("  PASS", name); }
	else { failed += 1; console.log("  FAIL", name, detail ?? ""); }
};

const IMAGE_ID = "att-1";
const imageRef = { attachmentId: IMAGE_ID, mediaType: "image/png", name: "shot.png", size: 4 };
let attachmentsReads = 0;
const fakeAttachments = {
	async readImageRequest(ref, target, signal) {
		signal?.throwIfAborted();
		attachmentsReads += 1;
		return { data: Buffer.from("PNG1"), mediaType: ref.mediaType, width: 1, height: 1 };
	},
	imageHostPath(ref) {
		return `C:\\attachments\\${ref.attachmentId}.png`;
	}
};

const userText = { id: "u0", role: "user", content: [{ type: "text", text: "describe" }], source: { kind: "user" } };
const userImage = { id: "u1", role: "user", content: [
	{ type: "text", text: "look at this" },
	{ type: "image", attachment: imageRef }
], source: { kind: "user" } };

const captured = [];
const server = createServer(async (req, res) => {
	const chunks = [];
	for await (const chunk of req) chunks.push(chunk);
	let body = {};
	try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { /* ignore */ }
	captured.push({ url: req.url, body, headers: req.headers });
	res.setHeader("content-type", "application/json");
	res.end(JSON.stringify({
		id: "chatcmpl-test", object: "chat.completion", created: 1, model: body.model,
		choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
		usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 }
	}));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

const catalogRows = [
	{ id: "vision-1", name: "Vision 1", multimodal: true, contextWindow: 128000, maxTokens: 8192, reasoning: false, accessible: true },
	{ id: "text-1", name: "Text 1", multimodal: false, contextWindow: 128000, maxTokens: 8192, reasoning: false, accessible: true }
];
let resolveAttachmentsCalls = 0;
const { adapter, invalidate } = createLobsterAdapter({
	catalog: { current: () => catalogRows },
	clientVersion: () => "1.0.0",
	resolveAccessToken: async () => "token-test",
	resolveChannel: () => ({ mode: "direct", baseUrl, active: "direct" }),
	resolveAttachments: () => {
		resolveAttachmentsCalls += 1;
		return fakeAttachments;
	},
	resolveImageAccess: (attachments, ref) => {
		const hostPath = attachments.imageHostPath(ref);
		return hostPath === undefined ? undefined : { readonlyPath: hostPath };
	}
});
invalidate();

{
	const vision = toPiModel(catalogRows[0], "1.0.0", baseUrl);
	const text = toPiModel(catalogRows[1], "1.0.0", baseUrl);
	check("multimodal model declares text+image", JSON.stringify(vision.input) === JSON.stringify(["text", "image"]), JSON.stringify(vision.input));
	check("text-only model declares text", JSON.stringify(text.input) === JSON.stringify(["text"]), JSON.stringify(text.input));
}

const run = async (model, messages, signal = AbortSignal.timeout(8000)) => {
	captured.length = 0;
	const call = await adapter.prepareCall("lobsterai", model);
	const options = { provider: "lobsterai", model, messages, signal };
	try {
		for await (const chunk of call.stream(options)) {
			if (chunk.type === "error") throw new Error(JSON.stringify(chunk));
		}
	} catch (error) {
		return { error: error instanceof Error ? error.message : String(error), body: captured[0]?.body };
	}
	return { error: undefined, body: captured[0]?.body };
};

const imageParts = (body) => {
	const json = JSON.stringify(body ?? {});
	return (json.match(/"image_url"/g) ?? []).length;
};

{
	attachmentsReads = 0;
	const out = await run("vision-1", [userText, userImage]);
	check("multimodal model sends the image without attachment error", out.error === undefined, out.error);
	check("compat layer keeps the image part upstream", imageParts(out.body) >= 1, JSON.stringify(out.body).slice(0, 800));
	check("the request used the injected attachment store", attachmentsReads >= 1 && resolveAttachmentsCalls >= 1, `reads=${attachmentsReads} calls=${resolveAttachmentsCalls}`);
}

{
	const out = await run("text-1", [userImage]);
	check("text-only model rejects image input", out.error !== undefined && /does not support image/i.test(out.error), out.error);
	check("rejection is not the durable attachment error", out.error !== undefined && !/durable attachment service/i.test(out.error), out.error);
}

{
	const replay = [
		userText,
		userImage,
		{ id: "a1", role: "assistant", content: [{ type: "text", text: "seen" }], source: { kind: "assistant" } },
		{ id: "t1", role: "tool", name: "document_render", content: [{ type: "text", text: "rendered" }, { type: "image", attachment: imageRef }] }
	];
	const out = await run("vision-1", replay);
	check("history replay with mixed text/image and tool-result image succeeds", out.error === undefined, out.error);
	check("replayed history keeps image parts", imageParts(out.body) >= 2, JSON.stringify(out.body ?? {}).slice(0, 800));
}

await new Promise((resolve) => server.close(resolve));
console.log(`\nRESULT: ${passed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
