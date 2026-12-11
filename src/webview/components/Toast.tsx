import { Check, CircleAlert, LoaderCircle, X } from "lucide-react";
import { AnimatePresence, m } from "motion/react";

export type Notice = { kind: "busy" | "success" | "error"; text: string };

const icons = { busy: LoaderCircle, error: CircleAlert, success: Check };

export function Toast({
	notice,
	close,
	placement = "top",
}: {
	notice?: Notice;
	close: () => void;
	placement?: "top" | "stage";
}) {
	const Icon = notice ? icons[notice.kind] : Check;
	return (
		<div className="toast-layer" data-placement={placement}>
			<AnimatePresence>
				{notice && (
					<m.div
						key="toast"
						layout
						className="workbench-toast"
						data-kind={notice.kind}
						role={notice.kind === "error" ? "alert" : "status"}
						aria-atomic="true"
						initial={{
							opacity: 0,
							y: -14,
							scale: 0.96,
						}}
						animate={{ opacity: 1, y: 0, scale: 1 }}
						exit={{
							opacity: 0,
							y: -10,
							scale: 0.97,
						}}
						transition={{ type: "spring", stiffness: 520, damping: 34 }}
					>
						<Icon
							size={16}
							aria-hidden="true"
							className={notice.kind === "busy" ? "spin" : undefined}
						/>
						<AnimatePresence mode="popLayout" initial={false}>
							<m.span
								key={notice.text}
								initial={{ opacity: 0, y: 6 }}
								animate={{ opacity: 1, y: 0 }}
								exit={{ opacity: 0, y: -6 }}
								transition={{ duration: 0.18 }}
							>
								{notice.text}
							</m.span>
						</AnimatePresence>
						{notice.kind === "busy" ? (
							<span aria-hidden="true" style={{ width: 4 }} />
						) : (
							<button type="button" onClick={close} aria-label="关闭通知">
								<X size={14} aria-hidden="true" />
							</button>
						)}
					</m.div>
				)}
			</AnimatePresence>
		</div>
	);
}
