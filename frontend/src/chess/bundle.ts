// Lazy-loaded chess bundle entry point. Everything that imports `chess.js` or piece SVGs is
// re-exported from here so Vite puts them in a separate chunk out of the main bundle, while the
// service worker still precaches the chunk for offline use.

export { Board } from "./Board";
export { ChessDiagram } from "./ChessDiagram";
export { ChessItemView } from "./ChessItemView";
export { ChessPuzzlesScreen, ChessTodayScreen } from "./ChessMixScreen";
export { ChessMoveCheck } from "./ChessMoveCheck";
export { ChessPlayOnScreen, ChessPlayScreen } from "./ChessPlayScreen";
