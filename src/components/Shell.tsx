"use client";
// The player needs WebGL, Web Audio and localStorage, so it only ever renders in the browser.
import dynamic from "next/dynamic";

const App = dynamic(() => import("./App"), { ssr: false, loading: () => <div className="boot">Tinta</div> });

export default function Shell() {
  return <App />;
}
