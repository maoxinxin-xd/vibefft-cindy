import { defineCapability } from "@miragari/async-exec/core";
import { ratios, resolution } from "../../contract/formats";

export const nano3 = defineCapability({
	schemaVersion: 1,
	id: "image.vibefft-nano3",
	version: "1.1.0",
	description:
		"Edit a frequency spectrogram using one Nano Banana 3 image reference.",
	input: {
		type: "object",
		additionalProperties: false,
		required: ["prompt", "fileId", "ratio"],
		properties: {
			ratio: { type: "string", enum: ratios },
			prompt: { type: "string", minLength: 1, maxLength: 5000 },
			fileId: { type: "string", pattern: "^[0-9a-fA-F]{24}$" },
		},
	},
	output: {
		type: "object",
		required: ["images"],
		properties: {
			images: { type: "array", minItems: 1, items: { type: "string" } },
		},
	},
	execution: {
		driver: "x-mivo",
		body: {
			modelType: "NANOBANANA",
			role: "cli",
			title: "VibeFFT spectrogram edit",
			action: "imagine",
			projectName: "",
			messageType: "image",
			modelFormat: { version: "GEMINI_NANO_BANANA_3" },
			payload: {
				prompt: "{{input.prompt}}",
				references: [{ type: "image", fileId: "{{input.fileId}}" }],
				imgRatio: "{{input.ratio}}",
				resolution,
				n: 1,
				enableSearch: false,
				credentialSource: "platform",
			},
		},
	},
	completion: {
		mode: "poll",
		remoteId: "$.id",
		status: {
			path: "$.content.status",
			map: {
				queued: "running",
				pending: "running",
				processing: "running",
				checking: "running",
				retry: "running",
				unknown: "running",
				completed: "succeeded",
				success: "succeeded",
				failed: "failed",
				failure: "failed",
				error: "failed",
			},
			default: "running",
		},
		result: { images: "$.content.images" },
		error: "$.content.error",
	},
	policy: { idempotent: false, deadlineMs: 240000, concurrency: 1 },
});
