import { AnimatePresence, m } from "motion/react";
import {
	type CSSProperties,
	type KeyboardEvent,
	type PointerEvent,
	type RefObject,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	moveSelection,
	resizeFromEdge,
	type Selection,
	stepStop,
} from "../../dsp/clips";
import { sampleRate } from "../../dsp/spectrogram";

const seconds = (samples: number) =>
	`${(samples / sampleRate).toFixed(1).replace(/\.0$/, "")}s`;
const clock = (samples: number) => {
	const value = samples / sampleRate;
	return `${Math.floor(value / 60)}:${(value % 60).toFixed(1).padStart(4, "0")}`;
};

/**
 * Renders the peaks once into an alpha mask; the visible layers are divs
 * painted with theme tokens through it, so the waveform follows Cindy's theme
 * without redrawing.
 */
function peaksMask(peaks: Float32Array) {
	const width = peaks.length / 2;
	const height = 96;
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return "";
	for (let x = 0; x < width; x++) {
		const top = height * (0.5 - 0.46 * peaks[x * 2 + 1]);
		const bottom = Math.max(height * (0.5 - 0.46 * peaks[x * 2]), top + 1.5);
		ctx.fillRect(x, top, 0.8, bottom - top);
	}
	return `url(${canvas.toDataURL()})`;
}

type Change = { range: Selection; stop: number };
type Drag = "move" | "start" | "end";

/**
 * The waveform is also the duration control: drag an edge to change the
 * window length (snapping to the fixed stops), drag the window to move it,
 * click anywhere to seek.
 */
export function Waveform({
	peaks,
	length,
	range,
	stop,
	onChange,
	onSeek,
	disabled,
	revision,
	surfaceRef,
}: {
	peaks: Float32Array;
	length: number;
	range: Selection;
	stop: number;
	onChange: (next: Change) => void;
	onSeek: (sample: number) => void;
	disabled: boolean;
	revision: number;
	surfaceRef: RefObject<HTMLDivElement | null>;
}) {
	const surface = useRef<HTMLDivElement | null>(null);
	const [dragging, setDragging] = useState<Drag>();
	const mask = useMemo(() => peaksMask(peaks), [peaks]);
	const left = (100 * range.start) / (length || 1);
	const right = 100 - (100 * range.end) / (length || 1);
	const layer = {
		backgroundColor: "currentColor",
		maskImage: mask,
		WebkitMaskImage: mask,
		maskSize: "100% 100%",
		WebkitMaskSize: "100% 100%",
	};

	const sampleAt = (clientX: number) => {
		const rect = surface.current?.getBoundingClientRect();
		if (!rect?.width) return 0;
		return Math.round(
			Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * length,
		);
	};

	/** Pointer drag with capture; a press without movement counts as a click. */
	function track(event: PointerEvent<HTMLElement>, kind: Drag | "seek") {
		if (disabled || !length || event.button !== 0) return;
		event.preventDefault();
		event.stopPropagation();
		const target = event.currentTarget;
		try {
			target.setPointerCapture(event.pointerId);
		} catch {
			// Synthetic or already-released pointers cannot be captured.
		}
		const origin = event.clientX;
		const offset = sampleAt(origin) - range.start;
		let moved = false;
		const move = (next: globalThis.PointerEvent) => {
			if (!moved && Math.abs(next.clientX - origin) < 3) return;
			moved = true;
			const at = sampleAt(next.clientX);
			if (kind === "seek") {
				onSeek(at);
				return;
			}
			setDragging(kind);
			onChange(
				kind === "move"
					? {
							range: moveSelection(range, "start", at - offset, length),
							stop,
						}
					: resizeFromEdge(range, kind, at, length),
			);
		};
		const end = (last: globalThis.PointerEvent) => {
			target.removeEventListener("pointermove", move);
			target.removeEventListener("pointerup", end);
			target.removeEventListener("pointercancel", end);
			setDragging(undefined);
			if (!moved && last.type === "pointerup") onSeek(sampleAt(last.clientX));
		};
		target.addEventListener("pointermove", move);
		target.addEventListener("pointerup", end);
		target.addEventListener("pointercancel", end);
	}

	function keys(event: KeyboardEvent, kind: Drag) {
		const direction =
			event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
		if (!direction || disabled || !length) return;
		event.preventDefault();
		event.stopPropagation();
		if (kind === "move") {
			const step = Math.round(sampleRate * (event.shiftKey ? 1 : 0.1));
			onChange({
				range: moveSelection(
					range,
					"start",
					range.start + direction * step,
					length,
				),
				stop,
			});
			return;
		}
		// Outward makes the window longer: right on the end, left on the start.
		const longer = (kind === "end" ? direction : -direction) as -1 | 1;
		onChange(stepStop(range, stop, longer, length));
	}

	const duration = seconds(range.end - range.start);

	return (
		<section
			className="wave-editor"
			data-empty={!length || undefined}
			data-dragging={dragging}
			aria-label="选区"
		>
			<div
				className="wave-surface"
				ref={(element) => {
					surface.current = element;
					surfaceRef.current = element;
				}}
				onPointerDown={(event) => track(event, "seek")}
			>
				<m.div
					key={revision}
					className="wave-layers"
					initial={length ? { opacity: 0, scaleY: 0.2 } : false}
					animate={{ opacity: 1, scaleY: 1 }}
					transition={{ type: "spring", stiffness: 260, damping: 26 }}
				>
					<div className="wave-canvas" style={layer} />
					<div
						className="wave-canvas wave-canvas-active"
						style={
							{
								...layer,
								"--sel-left": `${left}%`,
								"--sel-right": `${right}%`,
							} as CSSProperties
						}
					/>
				</m.div>
				{length > 0 && (
					<div
						className="wave-selection"
						style={{ left: `${left}%`, right: `${right}%` }}
						role="slider"
						tabIndex={disabled ? -1 : 0}
						aria-label="选区位置"
						aria-valuemin={0}
						aria-valuemax={length}
						aria-valuenow={range.start}
						aria-valuetext={`从 ${clock(range.start)} 开始，${duration}`}
						aria-disabled={disabled}
						onPointerDown={(event) => track(event, "move")}
						onKeyDown={(event) => keys(event, "move")}
					>
						<span className="wave-badge" aria-hidden="true">
							<AnimatePresence mode="popLayout" initial={false}>
								<m.span
									key={duration}
									initial={{ opacity: 0, y: 6 }}
									animate={{ opacity: 1, y: 0 }}
									exit={{ opacity: 0, y: -6 }}
									transition={{ type: "spring", stiffness: 600, damping: 36 }}
								>
									{duration}
								</m.span>
							</AnimatePresence>
						</span>
						{(["start", "end"] as const).map((edge) => (
							<span
								key={edge}
								className="wave-handle"
								data-edge={edge}
								role="slider"
								tabIndex={disabled ? -1 : 0}
								aria-label={edge === "start" ? "选区起点" : "选区终点"}
								aria-valuemin={0}
								aria-valuemax={length}
								aria-valuenow={range[edge]}
								aria-valuetext={`${clock(range[edge])}，选区 ${duration}`}
								aria-disabled={disabled}
								onPointerDown={(event) => track(event, edge)}
								onKeyDown={(event) => keys(event, edge)}
							/>
						))}
					</div>
				)}
				<div className="wave-playhead" />
			</div>
		</section>
	);
}
