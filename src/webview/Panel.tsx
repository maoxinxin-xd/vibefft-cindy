import {
	Download,
	Eraser,
	FileAudio,
	Sparkles,
	Upload,
	WandSparkles,
} from "lucide-react";
import {
	AnimatePresence,
	domAnimation,
	LazyMotion,
	MotionConfig,
	m,
	type Variants,
} from "motion/react";
import {
	type CSSProperties,
	type FormEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	defaultStop,
	type Ratio,
	ratioSize,
	windowStops,
} from "../contract/formats";
import { promptLimit } from "../contract/prompt";
import {
	defaultSelection,
	initialStop,
	replaceSelection,
	type Selection,
	waveformPeaks,
} from "../dsp/clips";
import { encodeWav, sampleRate } from "../dsp/spectrogram";
import { type Notice, Toast } from "./components/Toast";
import { type PlaybackScope, TrackPlayer } from "./components/TrackPlayer";
import { Waveform } from "./components/Waveform";
import { createAudioWorker, decodeAudio } from "./lib/audio";
import { downloadEditedImage, uploadAndEdit } from "./lib/edit";
import { polishPrompt } from "./lib/polish";
import { callHost, inCindy } from "./lib/rpc";
import { saveInCindy } from "./lib/save";

const emptyPeaks = new Float32Array(2048);

type Clip = {
	id: number;
	samples: Float32Array<ArrayBuffer>;
	media?: Blob;
	name: string;
	peaks: Float32Array;
};

const blankLength = windowStops[defaultStop].samples;

function blankClip(length = blankLength): Clip {
	return {
		id: 0,
		samples: new Float32Array(length),
		name: "",
		peaks: emptyPeaks,
	};
}

function useObjectUrl(blob?: Blob) {
	const [url, setUrl] = useState("");
	useEffect(() => {
		if (!blob) {
			setUrl("");
			return;
		}
		const next = URL.createObjectURL(blob);
		setUrl(next);
		return () => URL.revokeObjectURL(next);
	}, [blob]);
	return url;
}

function wav(samples: Float32Array) {
	return new Blob([encodeWav(samples)], { type: "audio/wav" });
}

const describe = (error: unknown, fallback: string) =>
	error instanceof Error && error.message ? error.message : fallback;

type Mode = "forward" | "back" | "fade";
type Cached = { url: string; ratio: Ratio };
type Shown = Cached & { id: number; mode: Mode };

const frameEase = [0.4, 0, 0.2, 1] as const;
// The sweep starts moving at once and settles slowly, so a click feels answered.
const sweepEase = [0.3, 0, 0.1, 1] as const;
const sweepSeconds = 0.7;
/**
 * A new spectrogram is laid over the old one, which stays fully opaque until
 * the sweep has covered it and is then dropped, so there is never a blank or a
 * flash of the target before its animation. Plain updates cross-fade instead.
 */
const frameVariants: Variants = {
	enter: (mode: Mode) =>
		mode === "fade"
			? {
					opacity: 0,
					transform: "scale(1.015)",
					clipPath: "inset(0% 0% 0% 0%)",
				}
			: {
					opacity: 1,
					transform: "scale(1)",
					clipPath:
						mode === "forward"
							? "inset(0% 100% 0% 0%)"
							: "inset(0% 0% 0% 100%)",
				},
	show: (mode: Mode) => ({
		opacity: 1,
		transform: "scale(1)",
		clipPath: "inset(0% 0% 0% 0%)",
		transition:
			mode === "fade"
				? { duration: 0.35, ease: frameEase }
				: { duration: sweepSeconds, ease: sweepEase },
	}),
	leave: (mode: Mode) =>
		mode === "fade"
			? {
					opacity: 0,
					transform: "scale(0.985)",
					transition: { duration: 0.35, ease: frameEase },
				}
			: { opacity: 0, transition: { delay: sweepSeconds, duration: 0.01 } },
};

const previewCacheSize = 16;

/** Drop the oldest cached previews, never the one on screen; revoke late so a frame mid-sweep keeps its image. */
function remember(
	cache: Map<string, Cached>,
	key: string,
	entry: Cached,
	visible?: string,
) {
	cache.delete(key);
	cache.set(key, entry);
	for (const [oldKey, old] of cache) {
		if (cache.size <= previewCacheSize) break;
		if (old.url === visible || oldKey === key) continue;
		cache.delete(oldKey);
		setTimeout(() => URL.revokeObjectURL(old.url), 3000);
	}
}

export function Panel() {
	const fileRef = useRef<HTMLInputElement>(null);
	const lifetime = useRef<AbortController | null>(null);
	const dragDepth = useRef(0);
	const [dragging, setDragging] = useState(false);
	const [clips, setClips] = useState<Clip[]>(() => [blankClip()]);
	const [activeId, setActiveId] = useState(0);
	const [range, setRange] = useState<Selection>(() =>
		defaultSelection(blankLength, defaultStop),
	);
	const [stop, setStop] = useState(defaultStop);
	const ratio = windowStops[stop].ratio;
	const [shown, setShown] = useState<Shown>();
	const shownRef = useRef<Shown | undefined>(undefined);
	const frames = useRef(0);
	// Clip ids restart for every file, so cached previews are scoped to a session.
	const session = useRef(0);
	const previews = useRef(new Map<string, Cached>());
	const [prompt, setPrompt] = useState("");
	const [busy, setBusy] = useState<"load" | "edit" | "polish" | "save">();
	const [notice, setNotice] = useState<Notice>();
	const [connected, setConnected] = useState(false);
	const [loginUrl, setLoginUrl] = useState("");

	const clip = clips.find((item) => item.id === activeId);
	const isOriginal = activeId === 0;
	const rangeKey = clip
		? `${session.current}:${clip.id}:${range.start}:${range.end}:${ratio}`
		: "";
	const audioUrl = useObjectUrl(clip?.media);
	const [playbackScope, setPlaybackScope] = useState<PlaybackScope>("all");
	const selectionAudio = useMemo(() => {
		if (
			playbackScope !== "selection" ||
			!clip?.media ||
			range.end <= range.start
		)
			return;
		return wav(clip.samples.subarray(range.start, range.end));
	}, [clip, playbackScope, range]);
	const selectionUrl = useObjectUrl(selectionAudio);
	const stageRef = useRef<HTMLDivElement>(null);
	const waveRef = useRef<HTMLDivElement>(null);
	const formRef = useRef<HTMLFormElement>(null);
	const seekRef = useRef<((seconds: number) => void) | null>(null);
	// Switching versions scans the new spectrogram in (direction follows the
	// version order); selection tweaks just cross-fade.
	const reveal = useRef<Mode>("fade");
	const latest = useRef({ clip, range, playbackScope, ratio });
	latest.current = { clip, range, playbackScope, ratio };

	const selectClip = (id: number) => {
		if (id !== activeId) reveal.current = id > activeId ? "forward" : "back";
		setActiveId(id);
	};

	const onFrame = useCallback((seconds: number | null) => {
		const stage = stageRef.current;
		const wave = waveRef.current;
		const { clip, range, playbackScope, ratio } = latest.current;
		const place = (
			el: HTMLElement | null,
			fraction: number | null,
			aspect?: number,
		) => {
			if (!el) return;
			const on = fraction !== null && fraction >= 0 && fraction <= 1;
			el.style.setProperty("--ph-on", on ? "1" : "0");
			if (!on) return;
			// The spectrogram is letterboxed to its canvas ratio inside the stage.
			const width = el.clientWidth;
			const height = el.clientHeight;
			const box = aspect
				? width / height > aspect
					? { w: height * aspect, h: height }
					: { w: width, h: width / aspect }
				: { w: width, h: height };
			const left = (width - box.w) / 2;
			el.style.setProperty("--ph-x", `${left + fraction * box.w}px`);
			el.style.setProperty("--ph-top", `${(height - box.h) / 2}px`);
			el.style.setProperty("--ph-h", `${box.h}px`);
		};
		if (seconds === null || !clip) {
			place(stage, null);
			place(wave, null);
			return;
		}
		const at =
			(playbackScope === "all" ? 0 : range.start) + seconds * sampleRate;
		place(wave, at / clip.samples.length);
		const { width, height } = ratioSize(ratio);
		place(
			stage,
			(at - range.start) / Math.max(1, range.end - range.start),
			width / height,
		);
	}, []);

	useEffect(() => {
		const leave = () => {
			dragDepth.current = 0;
			setDragging(false);
		};
		window.addEventListener("dragend", leave);
		return () => window.removeEventListener("dragend", leave);
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		lifetime.current = controller;
		let timer: ReturnType<typeof setTimeout>;
		let prepared = 0;
		async function checkConnection() {
			try {
				const status = await callHost(
					(rpc, signal) => rpc.getMivoStatus(undefined, { signal }),
					controller.signal,
				);
				if (controller.signal.aborted) return;
				setConnected(status.connected);
				if (!status.connected && Date.now() - prepared > 300000) {
					const login = await callHost(
						(rpc, signal) => rpc.prepareMivoLogin(undefined, { signal }),
						controller.signal,
					);
					if (!controller.signal.aborted) {
						setLoginUrl(login.url);
						prepared = Date.now();
					}
				}
			} catch {
				if (!controller.signal.aborted) setConnected(false);
			}
			if (!controller.signal.aborted) timer = setTimeout(checkConnection, 2000);
		}
		void checkConnection();
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, []);

	useEffect(() => {
		const cache = previews.current;
		return () => {
			for (const entry of cache.values()) URL.revokeObjectURL(entry.url);
			cache.clear();
		};
	}, []);

	// Keep the previous spectrogram on screen until the next one is ready, then
	// swap once. Version switches skip the debounce and hit the cache.
	useEffect(() => {
		if (!clip || range.end <= range.start) return;
		const show = (entry: Cached) => {
			const mode = reveal.current;
			reveal.current = "fade";
			if (shownRef.current?.url === entry.url) return;
			const next = { ...entry, id: ++frames.current, mode };
			shownRef.current = next;
			setShown(next);
		};
		const cached = previews.current.get(rangeKey);
		if (cached) {
			remember(previews.current, rangeKey, cached, shownRef.current?.url);
			show(cached);
			return;
		}
		const controller = new AbortController();
		const timer = setTimeout(
			async () => {
				let dsp: ReturnType<typeof createAudioWorker> | undefined;
				try {
					dsp = createAudioWorker();
					const response = await dsp.call(
						{
							kind: "analyze",
							samples: clip.samples.slice(range.start, range.end),
							ratio,
							preview: true,
						},
						controller.signal,
					);
					if (controller.signal.aborted || response.kind !== "source") return;
					const entry = { url: URL.createObjectURL(response.image), ratio };
					remember(previews.current, rangeKey, entry, shownRef.current?.url);
					show(entry);
				} catch (error) {
					if (!controller.signal.aborted)
						setNotice({ kind: "error", text: describe(error, "生成频谱失败") });
				} finally {
					dsp?.dispose();
				}
			},
			reveal.current === "fade" ? 160 : 0,
		);
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [clip, range, ratio, rangeKey]);

	// While idle, prepare the other versions' previews at the same selection so
	// switching to them is instant.
	useEffect(() => {
		if (!clip || !shown || busy || clips.length < 2) return;
		if (!previews.current.has(rangeKey)) return;
		const controller = new AbortController();
		const timer = setTimeout(async () => {
			for (const other of clips) {
				const key = `${session.current}:${other.id}:${range.start}:${range.end}:${ratio}`;
				if (other.id === clip.id || other.samples.length < range.end) continue;
				if (previews.current.has(key)) continue;
				const dsp = createAudioWorker();
				try {
					const response = await dsp.call(
						{
							kind: "analyze",
							samples: other.samples.slice(range.start, range.end),
							ratio,
							preview: true,
						},
						controller.signal,
					);
					if (controller.signal.aborted) return;
					if (response.kind === "source")
						remember(
							previews.current,
							key,
							{ url: URL.createObjectURL(response.image), ratio },
							shownRef.current?.url,
						);
				} catch {
					return;
				} finally {
					dsp.dispose();
				}
			}
		}, 400);
		return () => {
			controller.abort();
			clearTimeout(timer);
		};
	}, [clip, clips, shown, busy, range, ratio, rangeKey]);

	useEffect(() => {
		if (!notice || notice.kind === "busy") return;
		const timer = setTimeout(
			() => setNotice(undefined),
			notice.kind === "error" ? 8000 : 3000,
		);
		return () => clearTimeout(timer);
	}, [notice]);

	async function load(file?: File) {
		const signal = lifetime.current?.signal;
		if (!file || !signal || busy || !isOriginal) return;
		setBusy("load");
		setNotice({ kind: "busy", text: "正在解析音轨" });
		try {
			const samples = await decodeAudio(file);
			signal.throwIfAborted();
			const video =
				file.type.startsWith("video/") ||
				/\.(mp4|mov|webm|mkv|m4v)$/i.test(file.name);
			session.current += 1;
			setClips([
				{
					id: 0,
					samples,
					media: video ? wav(samples) : file,
					peaks: waveformPeaks(samples),
					name: video ? `${file.name.replace(/\.[^.]+$/, "")}.wav` : file.name,
				},
			]);
			const first = initialStop(samples.length);
			reveal.current = "forward";
			setActiveId(0);
			setStop(first);
			setRange(defaultSelection(samples.length, first));
			setNotice(undefined);
		} catch (error) {
			if (!signal.aborted)
				setNotice({ kind: "error", text: describe(error, "无法读取音轨") });
		} finally {
			if (!signal.aborted) setBusy(undefined);
		}
	}

	function clearOriginal() {
		if (!isOriginal || !clip?.media || busy) return;
		session.current += 1;
		reveal.current = "fade";
		setClips([blankClip(clip.samples.length), ...clips.slice(1)]);
	}

	async function edit(event: FormEvent) {
		event.preventDefault();
		const lifetimeSignal = lifetime.current?.signal;
		if (
			!clip ||
			range.end <= range.start ||
			!prompt.trim() ||
			!lifetimeSignal ||
			busy ||
			!connected
		)
			return;
		const signal = AbortSignal.any([
			lifetimeSignal,
			AbortSignal.timeout(300000),
		]);
		setBusy("edit");
		setNotice({ kind: "busy", text: "正在准备选区频谱" });
		let dsp: ReturnType<typeof createAudioWorker> | undefined;
		try {
			dsp = createAudioWorker();
			const selected = clip.samples.slice(range.start, range.end);
			const duration = selected.length / sampleRate;
			const reference = await dsp.call(
				{ kind: "analyze", samples: selected, ratio },
				signal,
			);
			if (reference.kind !== "source") throw new Error("无法读取选区频谱");
			setNotice({ kind: "busy", text: "Nano 3 正在编辑选区" });
			const id = await uploadAndEdit(
				reference.image,
				prompt.trim(),
				duration,
				ratio,
				signal,
			);
			while (!signal.aborted) {
				const status = await callHost(
					(rpc, signal) => rpc.getEditStatus(undefined, { signal }),
					signal,
				);
				if (!("id" in status) || status.id !== id)
					throw new Error("后台任务已重置");
				if (status.phase === "failed") throw new Error(status.message);
				if (status.phase === "ready") {
					setNotice({ kind: "busy", text: "正在重建音轨" });
					const image = await downloadEditedImage(
						id,
						status.size,
						status.mime,
						signal,
					);
					const response = await dsp.call({ kind: "restore", image }, signal);
					if (response.kind !== "audio") throw new Error("音轨重建失败");
					const samples = replaceSelection(
						clip.samples,
						range,
						response.samples,
					);
					const nextId = clips.length;
					const next = {
						id: nextId,
						samples,
						media: wav(samples),
						name: `vibefft-result-${nextId}.wav`,
						peaks: waveformPeaks(samples),
					};
					setClips((items) => [...items, next]);
					reveal.current = "forward";
					setActiveId(nextId);
					setNotice({ kind: "success", text: `已生成结果 ${nextId}` });
					return;
				}
				await new Promise((resolve) => setTimeout(resolve, 1400));
			}
			signal.throwIfAborted();
		} catch (error) {
			if (!lifetimeSignal.aborted)
				setNotice({ kind: "error", text: describe(error, "频谱编辑失败") });
		} finally {
			dsp?.dispose();
			if (!lifetimeSignal.aborted) setBusy(undefined);
		}
	}

	async function polish() {
		const signal = lifetime.current?.signal;
		if (!signal || busy || !prompt.trim() || range.end <= range.start) return;
		setBusy("polish");
		setNotice({ kind: "busy", text: "正在润色提示词" });
		try {
			setPrompt(
				await polishPrompt(
					prompt.trim(),
					(range.end - range.start) / sampleRate,
					signal,
				),
			);
			setNotice({ kind: "success", text: "提示词已润色" });
		} catch (error) {
			if (!signal.aborted)
				setNotice({ kind: "error", text: describe(error, "润色失败") });
		} finally {
			if (!signal.aborted) setBusy(undefined);
		}
	}

	async function save() {
		const signal = lifetime.current?.signal;
		if (!signal || !clip?.media || busy) return;
		setBusy("save");
		setNotice({ kind: "busy", text: "正在准备保存" });
		try {
			const saved = await saveInCindy(clip.media, clip.name, signal);
			setNotice(saved ? { kind: "success", text: "已保存音频" } : undefined);
		} catch (error) {
			if (!signal.aborted)
				setNotice({ kind: "error", text: describe(error, "保存失败") });
		} finally {
			if (!signal.aborted) setBusy(undefined);
		}
	}

	const canGenerate =
		connected && Boolean(clip) && Boolean(prompt.trim()) && !busy;
	const editNotice =
		busy === "edit" && notice?.kind === "busy" ? notice : undefined;
	const spring = { type: "spring", stiffness: 420, damping: 34 } as const;

	return (
		<MotionConfig reducedMotion="user">
			<LazyMotion features={domAnimation} strict>
				<main
					className="studio"
					onDragOver={(event) => event.preventDefault()}
					onDragEnter={(event) => {
						event.preventDefault();
						if (isOriginal && !busy && ++dragDepth.current === 1)
							setDragging(true);
					}}
					onDragLeave={() => {
						dragDepth.current = Math.max(0, dragDepth.current - 1);
						if (!dragDepth.current) setDragging(false);
					}}
					onDrop={(event) => {
						event.preventDefault();
						dragDepth.current = 0;
						setDragging(false);
						void load(event.dataTransfer.files[0]);
					}}
				>
					<input
						ref={fileRef}
						type="file"
						accept="audio/*,video/*,.wav,.mp3,.m4a,.flac,.ogg,.mkv"
						hidden
						onChange={(event) => {
							void load(event.currentTarget.files?.[0]);
							event.currentTarget.value = "";
						}}
					/>

					<header className="studio-bar">
						<nav className="clip-strip" aria-label="音频版本">
							<AnimatePresence initial={false}>
								{clips.map((item) => (
									<m.button
										layout="position"
										type="button"
										className="clip-tab"
										key={item.id}
										initial={{ opacity: 0, scale: 0.6, x: -8 }}
										animate={{ opacity: 1, scale: 1, x: 0 }}
										transition={spring}
										disabled={Boolean(busy)}
										aria-pressed={activeId === item.id}
										onClick={() => selectClip(item.id)}
										ref={(el: HTMLButtonElement | null) => {
											if (el && activeId === item.id)
												el.scrollIntoView({
													block: "nearest",
													inline: "nearest",
												});
										}}
									>
										{activeId === item.id && (
											<m.span
												layoutId="clip-pill"
												className="clip-pill"
												transition={spring}
											/>
										)}
										<span>
											{item.id === 0 ? "原始音频" : `结果 ${item.id}`}
										</span>
									</m.button>
								))}
							</AnimatePresence>
						</nav>
						{connected ? (
							<span className="mivo-chip" data-state="online">
								<i className="mivo-dot" />
								Mivo 已连接
							</span>
						) : loginUrl ? (
							<a
								className="mivo-chip"
								data-state="offline"
								href={loginUrl}
								target={inCindy ? undefined : "_blank"}
								rel={inCindy ? "noreferrer" : "noopener noreferrer"}
							>
								<i className="mivo-dot" />
								连接 Mivo
							</a>
						) : (
							<span className="mivo-chip">
								<i className="mivo-dot" />
								Mivo
							</span>
						)}
					</header>

					<section
						ref={stageRef}
						className="stage"
						aria-label="选区频谱"
						data-busy={busy}
					>
						<AnimatePresence initial={false} custom={shown?.mode}>
							{shown && (
								<m.div
									key={shown.id}
									className="stage-frame"
									data-sweep={shown.mode === "fade" ? undefined : shown.mode}
									style={
										{
											"--ar": `${ratioSize(shown.ratio).width} / ${ratioSize(shown.ratio).height}`,
											"--arn":
												ratioSize(shown.ratio).width /
												ratioSize(shown.ratio).height,
										} as CSSProperties
									}
									custom={shown.mode}
									variants={frameVariants}
									initial="enter"
									animate="show"
									exit="leave"
								>
									<img
										src={shown.url}
										alt="选区频谱"
										className="stage-image"
										draggable={false}
									/>
									{shown.mode !== "fade" && (
										<m.span
											className="stage-sweep"
											aria-hidden="true"
											initial={{
												// Mirrored by CSS when going back, so -100% is always "behind".
												transform: "translateX(-100%)",
												opacity: 1,
											}}
											animate={{
												transform: "translateX(0%)",
												opacity: [1, 1, 0],
											}}
											transition={{
												duration: sweepSeconds,
												ease: sweepEase,
												opacity: { duration: sweepSeconds, times: [0, 0.8, 1] },
											}}
										/>
									)}
								</m.div>
							)}
						</AnimatePresence>

						{(busy === "load" || (clip && !shown)) && (
							<div className="stage-shimmer" aria-hidden="true" />
						)}
						{busy === "edit" && (
							<div className="stage-scan" aria-hidden="true" />
						)}
						<div className="stage-playhead" aria-hidden="true" />

						<AnimatePresence>
							{clip && (
								<m.div
									className="stage-actions"
									initial={{ opacity: 0, y: -6 }}
									animate={{ opacity: 1, y: 0 }}
									exit={{ opacity: 0, y: -6 }}
									transition={spring}
								>
									{isOriginal && (
										<>
											<button
												type="button"
												className="stage-action"
												disabled={Boolean(busy)}
												onClick={() => fileRef.current?.click()}
												title={clip.media ? "替换素材" : "导入音频或视频"}
												aria-label={clip.media ? "替换素材" : "导入音频或视频"}
											>
												<Upload size={15} aria-hidden="true" />
											</button>
											<button
												type="button"
												className="stage-action"
												disabled={!clip.media || Boolean(busy)}
												onClick={clearOriginal}
												title="清空原始音频"
												aria-label="清空原始音频"
											>
												<Eraser size={15} aria-hidden="true" />
											</button>
										</>
									)}
									{clip.media &&
										(inCindy ? (
											<button
												type="button"
												className="stage-action"
												title="下载当前版本"
												aria-label="下载当前版本"
												disabled={!audioUrl || Boolean(busy)}
												onClick={save}
											>
												<Download size={15} aria-hidden="true" />
											</button>
										) : (
											<a
												className="stage-action"
												href={audioUrl || undefined}
												download={clip.name}
												title="下载当前版本"
												aria-label="下载当前版本"
											>
												<Download size={15} aria-hidden="true" />
											</a>
										))}
								</m.div>
							)}
						</AnimatePresence>

						<AnimatePresence>
							{dragging && isOriginal && (
								<m.div
									className="stage-drop"
									initial={{ opacity: 0, scale: 0.97 }}
									animate={{ opacity: 1, scale: 1 }}
									exit={{ opacity: 0, scale: 0.98 }}
									transition={{ duration: 0.18 }}
								>
									<FileAudio size={22} aria-hidden="true" />
									{clip?.media ? "松开以替换素材" : "松开以导入"}
								</m.div>
							)}
						</AnimatePresence>
						<Toast
							notice={editNotice}
							close={() => setNotice(undefined)}
							placement="stage"
						/>
					</section>

					<section className="transport" aria-label="当前版本">
						<Waveform
							peaks={clip?.peaks ?? emptyPeaks}
							length={clip?.samples.length ?? 0}
							range={range}
							stop={stop}
							onChange={(next) => {
								setStop(next.stop);
								setRange(next.range);
							}}
							onSeek={(sample) => {
								const offset =
									playbackScope === "all" ? 0 : sample - range.start;
								if (
									playbackScope === "selection" &&
									(offset < 0 || sample > range.end)
								)
									return;
								seekRef.current?.(
									(playbackScope === "all" ? sample : offset) / sampleRate,
								);
							}}
							disabled={!clip || Boolean(busy)}
							revision={clip?.id ?? -1}
							surfaceRef={waveRef}
						/>
						<TrackPlayer
							url={playbackScope === "all" ? audioUrl : selectionUrl}
							scope={playbackScope}
							setScope={setPlaybackScope}
							canSelectScope={Boolean(clip?.media)}
							label="当前版本"
							onFrame={onFrame}
							seekRef={seekRef}
							onError={() =>
								setNotice({ kind: "error", text: "无法播放这段音频" })
							}
						/>
					</section>

					<form ref={formRef} className="clip-composer" onSubmit={edit}>
						<label htmlFor="prompt" className="sr-only">
							想怎么改？
						</label>
						<div className="prompt-box" data-disabled={!clip || undefined}>
							{(busy === "edit" || busy === "polish") && (
								<div className="prompt-progress" aria-hidden="true" />
							)}
							<textarea
								id="prompt"
								maxLength={promptLimit}
								value={prompt}
								rows={3}
								placeholder={
									clip?.media
										? "想怎么改这段声音？例如：加入远处的鸟鸣，人声保持不变"
										: "想创作什么声音？例如：雨点逐渐变密，末尾响起一声闷雷"
								}
								disabled={!clip || Boolean(busy)}
								onChange={(event) => setPrompt(event.target.value)}
								onKeyDown={(event) => {
									if (
										event.key === "Enter" &&
										(event.metaKey || event.ctrlKey)
									) {
										event.preventDefault();
										if (canGenerate) formRef.current?.requestSubmit();
									}
								}}
							/>
							<div className="prompt-actions">
								<button
									type="button"
									className="prompt-action"
									onClick={polish}
									disabled={Boolean(busy) || !clip || !prompt.trim()}
									title="润色提示词"
								>
									<WandSparkles size={14} aria-hidden="true" />
									润色
								</button>
								<span className="prompt-count" aria-hidden="true">
									{prompt.length}/{promptLimit}
								</span>
								<button
									type="submit"
									className="prompt-action"
									disabled={!canGenerate}
									title={connected ? "生成（⌘↵）" : "先连接 Mivo"}
								>
									<Sparkles size={14} aria-hidden="true" />
									生成
								</button>
							</div>
						</div>
					</form>
					<Toast
						notice={editNotice ? undefined : notice}
						close={() => setNotice(undefined)}
					/>
				</main>
			</LazyMotion>
		</MotionConfig>
	);
}
