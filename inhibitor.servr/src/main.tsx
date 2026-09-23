import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";

// NOTE: StrictMode is intentionally not used — its double mounting would create
// and dispose a WebGL context twice per match, which is wasteful for a game.
createRoot(document.getElementById("root")!).render(<App />);
