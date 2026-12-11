import { createRoot } from "react-dom/client";
import { Panel } from "./Panel";
import "./app.css";

// Cindy injects its theme tokens; the plain browser preview borrows defaults.
if (import.meta.env.DEV && location.protocol !== "cindy-ghost:")
	void import("./dev-tokens.css");

const root = document.getElementById("root");
if (!root) throw new Error("Panel root is missing");
createRoot(root).render(<Panel />);
