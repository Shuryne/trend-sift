import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import ReaderLikes from "./components/ReaderLikes";
import "./styles/tokens.css";
import "./styles/index.css";
import "./styles/share.css";
import "./styles/reading.css";
import "./styles/journal.css";
import "./styles/lookup.css";
import "./styles/repositories.css";

const reader = document.getElementById("reader-likes");
ReactDOM.createRoot(reader ?? document.getElementById("root")!).render(
  <React.StrictMode>
    {reader ? <ReaderLikes /> : <App />}
  </React.StrictMode>,
);
