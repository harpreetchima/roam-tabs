import React, { useContext, useEffect, useRef, useState } from "react";
import { StackContext } from "../Context";
import { Tooltip, Position } from "@blueprintjs/core";

export const Minimap = () => {
  const context = useContext(StackContext);
  if (!context) throw new Error("Minimap must be used within StackProvider");
  const { stack, containerRef, minimapRef, thumbRef, metricsRef, scheduleMetrics, focusedIndex } = context;
  const dragRef = useRef<{ x: number; scrollLeft: number; behavior: string; element: HTMLDivElement } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const TooltipAny = Tooltip as any;

  const endDrag = () => {
    const drag = dragRef.current;
    if (!drag) return;
    drag.element.style.scrollBehavior = drag.behavior;
    dragRef.current = null;
    setIsDragging(false);
    scheduleMetrics();
  };
  useEffect(() => () => {
    const drag = dragRef.current;
    if (drag) drag.element.style.scrollBehavior = drag.behavior;
    dragRef.current = null;
  }, []);

  const moveTo = (left: number, smooth: boolean) => {
    const container = containerRef.current;
    if (!container) return;
    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    container.scrollTo({ left: Math.max(0, Math.min(metricsRef.current.maxScroll, left)), behavior: smooth && !reducedMotion ? "smooth" : "instant" as ScrollBehavior });
    scheduleMetrics();
  };

  return <div ref={minimapRef} id="roam-stack-indicator" className="roam-stack-minimap"
    style={{ visibility: "hidden" }}
    onPointerDown={(event) => {
      if (event.button !== 0 || event.target === thumbRef.current) return;
      const metrics = metricsRef.current;
      if (metrics.scale <= 0) return;
      const left = event.clientX - event.currentTarget.getBoundingClientRect().left - 6;
      moveTo((left - metrics.thumbWidth / 2) / metrics.scale, true);
    }}>
    <div style={{ width: "100%", height: "100%" }}>
      <div className="roam-stack-minimap-preview">
        {stack.map((item, index) => <TooltipAny key={item.id} content={item.title}
          position={Position.TOP} hoverOpenDelay={0} transitionDuration={100} disabled={isDragging}>
          <div className={`minimap-block ${index === focusedIndex ? "minimap-block-focused" : ""}`} />
        </TooltipAny>)}
      </div>
      <div ref={thumbRef} className="minimap-thumb" role="slider" tabIndex={0}
        aria-label="Position in open tabs" aria-valuemin={0} aria-valuemax={100}
        aria-orientation="horizontal" style={{ touchAction: "none", transition: isDragging ? "none" : undefined }}
        onPointerDown={(event) => {
          if (event.button !== 0 || !containerRef.current || metricsRef.current.scale <= 0) return;
          event.preventDefault();
          event.stopPropagation();
          const element = containerRef.current;
          dragRef.current = { x: event.clientX, scrollLeft: element.scrollLeft, behavior: element.style.scrollBehavior, element };
          element.style.scrollBehavior = "auto";
          event.currentTarget.setPointerCapture(event.pointerId);
          setIsDragging(true);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          const metrics = metricsRef.current;
          if (!drag || metrics.scale <= 0) return;
          moveTo(drag.scrollLeft + (event.clientX - drag.x) / metrics.scale, false);
        }}
        onPointerUp={endDrag} onPointerCancel={endDrag} onLostPointerCapture={endDrag}
        onKeyDown={(event) => {
          const metrics = metricsRef.current;
          const step = metrics.viewportWidth * 0.7;
          const targets: Record<string, number> = { ArrowLeft: metrics.scrollLeft - step, ArrowRight: metrics.scrollLeft + step, Home: 0, End: metrics.maxScroll };
          if (!(event.key in targets)) return;
          event.preventDefault();
          moveTo(targets[event.key], true);
        }} />
    </div>
  </div>;
};
