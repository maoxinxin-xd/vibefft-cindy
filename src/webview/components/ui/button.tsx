import { cva } from "class-variance-authority";
import { type ClassValue, clsx } from "clsx";
import type { ComponentProps } from "react";
import { twMerge } from "tailwind-merge";

const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
const buttonVariants = cva(
	"inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50",
);

export function Button({ className, ...props }: ComponentProps<"button">) {
	return (
		<button
			type="button"
			className={cn(buttonVariants(), className)}
			{...props}
		/>
	);
}
