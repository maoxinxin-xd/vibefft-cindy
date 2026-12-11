import { Pause, Play, Volume2, VolumeX } from "lucide-react";
import { AnimatePresence, m } from "motion/react";
import { type RefObject, useEffect, useRef, useState } from "react";

function timeLabel(seconds: number) {
	const total = Math.max(0, Math.floor(seconds));
	return `${Math.floor(total / 60)}:${(total % 60).toString().padStart(2, "0")}`;
}

export type PlaybackScope = "all" | "selection";

const scopes: { value: PlaybackScope; label: string }[] = [
	{ value: "all", label: "听全部" },
	{ value: "selection", label: "听选区" },
];

export function TrackPlayer({
	url,
	label,
	onError,
	onFrame,
	scope,
	setScope,
	canSelectScope,
	seekRef,
}: {
	url: string;
	label: string;
	onError: () => void;
	/** Called every animation frame while playing; `null` hides playheads. */
	onFrame: (seconds: number | null) => void;
	scope: PlaybackScope;
	setScope: (value: PlaybackScope) => void;
	canSelectScope: boolean;
	/** Filled with a seek function (seconds on the current source). */
	seekRef: RefObject<((seconds: number) => void) | null>;
}) {
	const audio = useRef<HTMLAudioElement>(null);
	const frameRef = useRef(onFrame);
	frameRef.current = onFrame;
	const [playing, setPlaying] = useState(false);
	const [muted, setMuted] = useState(false);
	const [duration, setDuration] = useState(0);
	const [position, setPosition] = useState(0);
	const VolumeIcon = muted ? VolumeX : Volume2;

	useEffect(() => {
		if (!playing) return;
		let frame = 0;
		const tick = () => {
			const player = audio.current;
			if (player) {
				setPosition(player.currentTime);
				frameRef.current(player.currentTime);
			}
			frame = requestAnimationFrame(tick);
		};
		frame = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(frame);
	}, [playing]);

	seekRef.current = (value: number) => {
		const player = audio.current;
		if (!player || !duration) return;
		const next = Math.max(0, Math.min(duration, value));
		player.currentTime = next;
		setPosition(next);
		frameRef.current(next);
	};

	function toggle() {
		const player = audio.current;
		if (!player) return;
		if (!player.paused) {
			player.pause();
			return;
		}
		void player.play().catch(onError);
	}

	return (
		<fieldset className="track-player" aria-label={`${label}播放器`}>
			{/* biome-ignore lint/a11y/useMediaCaption: user audio has no source captions */}
			<audio
				ref={audio}
				src={url || undefined}
				preload="metadata"
				hidden
				onLoadedMetadata={({ currentTarget }) =>
					setDuration(
						Number.isFinite(currentTarget.duration)
							? currentTarget.duration
							: 0,
					)
				}
				onTimeUpdate={({ currentTarget }) => {
					if (currentTarget.paused) setPosition(currentTarget.currentTime);
				}}
				onPlay={() => setPlaying(true)}
				onEmptied={() => {
					setPlaying(false);
					setPosition(0);
					setDuration(0);
					frameRef.current(null);
				}}
				onPause={() => setPlaying(false)}
				onEnded={() => {
					setPlaying(false);
					frameRef.current(null);
				}}
				onError={url ? onError : undefined}
			/>
			<button
				type="button"
				className="track-play"
				onClick={toggle}
				disabled={!url}
				data-playing={playing || undefined}
				aria-label={`${playing ? "暂停" : "播放"}${label}`}
			>
				<AnimatePresence initial={false} mode="popLayout">
					<m.span
						key={playing ? "pause" : "play"}
						className="grid place-items-center"
						initial={{ scale: 0.4, opacity: 0, rotate: -30 }}
						animate={{ scale: 1, opacity: 1, rotate: 0 }}
						exit={{ scale: 0.4, opacity: 0, rotate: 30 }}
						transition={{ type: "spring", stiffness: 600, damping: 30 }}
					>
						{playing ? (
							<Pause aria-hidden="true" size={11} fill="currentColor" />
						) : (
							<Play
								aria-hidden="true"
								size={11}
								fill="currentColor"
								style={{ marginLeft: 2 }}
							/>
						)}
					</m.span>
				</AnimatePresence>
			</button>
			<span className="track-clock" aria-live="off">
				<b>{timeLabel(position)}</b>
				<span>/ {timeLabel(duration)}</span>
			</span>
			<fieldset className="segmented" aria-label="播放范围">
				{scopes.map((item) => (
					<button
						key={item.value}
						type="button"
						disabled={!canSelectScope}
						aria-pressed={scope === item.value}
						onClick={() => setScope(item.value)}
					>
						{scope === item.value && (
							<m.span
								layoutId="scope-pill"
								className="segmented-pill"
								transition={{ type: "spring", stiffness: 500, damping: 36 }}
							/>
						)}
						<span>{item.label}</span>
					</button>
				))}
			</fieldset>
			<button
				type="button"
				className="track-volume"
				aria-label={`${muted ? "取消静音" : "静音"}${label}`}
				aria-pressed={muted}
				disabled={!url}
				onClick={() => {
					if (!audio.current) return;
					audio.current.muted = !audio.current.muted;
					setMuted(audio.current.muted);
				}}
			>
				<VolumeIcon aria-hidden="true" size={14} />
			</button>
		</fieldset>
	);
}
