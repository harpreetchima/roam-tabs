import React, { useContext } from "react";
import { StackContext } from "../Context";
import { PageCard } from "./PageCard";
import { Minimap } from "./Minimap";

export const Layout = () => {
  const context = useContext(StackContext);
  if (!context) throw new Error("Layout must be used within StackProvider");
  const { stack, containerRef, handleScroll } = context;
  return <div className="roam-stack-layout">
    <Minimap />
    <div ref={containerRef} onScroll={handleScroll} className="roam-stack-layout-container">
      {stack.length === 0 && <div className="roam-stack-empty-state"><div className="roam-stack-empty-text">No tabs</div></div>}
      {stack.map((item, index) => <PageCard key={item.id} item={item} index={index} total={stack.length} />)}
    </div>
  </div>;
};
