import { X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { ElasticBrandMark } from "./Brand";
import {
  inertiaHasSettled,
  releaseVelocity,
  stepInertia,
  type MotionBounds,
} from "../lib/inertialDrag";

type Position = { x: number; y: number };

export function FloatingMenu({ children, onOpenChange }: { children: ReactNode; onOpenChange?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [coasting, setCoasting] = useState(false);
  const [featherMotion, setFeatherMotion] = useState<"idle" | "opening" | "closing">("idle");
  const [position, setPosition] = useState<Position>(() => savedPosition());
  const [naturalHeight, setNaturalHeight] = useState(420);
  const positionRef = useRef(position);
  const inertiaFrame = useRef<number | null>(null);
  const drag = useRef<{
    pointerId: number;
    start: Position;
    origin: Position;
    moved: boolean;
    lastPointer: Position;
    lastAt: number;
    velocity: Position;
  } | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const items = panel.current;
    if (!items) return;
    const measure = () => setNaturalHeight(items.scrollHeight + 64);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(items);
    return () => observer.disconnect();
  }, [children]);

  useEffect(() => {
    function resize() {
      cancelInertia();
      moveTo(constrain(positionRef.current));
    }
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);

  useEffect(() => () => {
    if (inertiaFrame.current !== null) window.cancelAnimationFrame(inertiaFrame.current);
  }, []);

  useEffect(() => {
    if (featherMotion === "idle") return;
    const timer = window.setTimeout(() => setFeatherMotion("idle"), 700);
    return () => window.clearTimeout(timer);
  }, [featherMotion]);

  function pointerDown(event: React.PointerEvent<HTMLButtonElement>) {
    cancelInertia();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin: positionRef.current,
      moved: false,
      lastPointer: { x: event.clientX, y: event.clientY },
      lastAt: event.timeStamp,
      velocity: { x: 0, y: 0 },
    };
  }

  function pointerMove(event: React.PointerEvent<HTMLButtonElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.current.start.x;
    const dy = event.clientY - drag.current.start.y;
    if (Math.abs(dx) + Math.abs(dy) > 5 && !drag.current.moved) {
      drag.current.moved = true;
      setDragging(true);
    }
    const elapsed = event.timeStamp - drag.current.lastAt;
    if (elapsed > 0) {
      const instantX = (event.clientX - drag.current.lastPointer.x) / elapsed;
      const instantY = (event.clientY - drag.current.lastPointer.y) / elapsed;
      drag.current.velocity = {
        x: drag.current.velocity.x * .48 + instantX * .52,
        y: drag.current.velocity.y * .48 + instantY * .52,
      };
      drag.current.lastPointer = { x: event.clientX, y: event.clientY };
      drag.current.lastAt = event.timeStamp;
    }
    moveTo(constrain({ x: drag.current.origin.x + dx, y: drag.current.origin.y + dy }));
  }

  function pointerUp(event: React.PointerEvent<HTMLButtonElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    const completedDrag = drag.current;
    const moved = completedDrag.moved;
    const finalPosition = moved
      ? constrain({
          x: completedDrag.origin.x + event.clientX - completedDrag.start.x,
          y: completedDrag.origin.y + event.clientY - completedDrag.start.y,
        })
      : position;
    drag.current = null;
    setDragging(false);
    if (!moved) {
      persistPosition(finalPosition);
      changeOpen(!open);
      return;
    }

    moveTo(finalPosition);
    const velocity = releaseVelocity(completedDrag.velocity, event.timeStamp - completedDrag.lastAt);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || inertiaHasSettled(velocity)) {
      persistPosition(finalPosition);
    } else {
      startInertia(finalPosition, velocity);
    }
  }

  function pointerCancelled(event: React.PointerEvent<HTMLButtonElement>) {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    drag.current = null;
    setDragging(false);
    persistPosition(positionRef.current);
  }

  function startInertia(start: Position, launchVelocity: Position) {
    cancelInertia();
    let currentPosition = start;
    let currentVelocity = launchVelocity;
    let previousTime = performance.now();
    setCoasting(true);

    const advance = (time: number) => {
      const next = stepInertia(currentPosition, currentVelocity, time - previousTime, motionBounds());
      currentPosition = next.position;
      currentVelocity = next.velocity;
      previousTime = time;
      moveTo(currentPosition);
      if (inertiaHasSettled(currentVelocity)) {
        inertiaFrame.current = null;
        setCoasting(false);
        persistPosition(currentPosition);
      } else {
        inertiaFrame.current = window.requestAnimationFrame(advance);
      }
    };

    inertiaFrame.current = window.requestAnimationFrame(advance);
  }

  function cancelInertia() {
    if (inertiaFrame.current !== null) window.cancelAnimationFrame(inertiaFrame.current);
    inertiaFrame.current = null;
    setCoasting(false);
  }

  function moveTo(next: Position) {
    positionRef.current = next;
    setPosition(next);
  }

  function changeOpen(next: boolean) {
    if (next === open) return;
    setOpen(next);
    onOpenChange?.(next);
    setFeatherMotion(next ? "opening" : "closing");
  }

  function keyboardToggle(event: React.KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    changeOpen(!open);
  }

  const panelOnLeft = position.x > window.innerWidth / 2;
  const panelAbove = position.y > window.innerHeight / 2;
  const availableHeight = panelAbove
    ? position.y + 56 - 12
    : window.innerHeight - position.y - 12;
  const menuHeight = Math.max(56, Math.min(naturalHeight, availableHeight));
  const classes = [
    "floating",
    open ? "floating--open" : "",
    dragging ? "floating--dragging" : "",
    coasting ? "floating--coasting" : "",
    featherMotion !== "idle" ? `floating--feather-${featherMotion}` : "",
    panelOnLeft ? "floating--left" : "floating--right",
    panelAbove ? "floating--above" : "floating--below",
  ].filter(Boolean).join(" ");
  return (
    <div
      className={classes}
      style={{
        left: position.x,
        top: position.y,
        "--floating-menu-height": `${menuHeight}px`,
      } as CSSProperties}
    >
      <div className="floating__shell">
        <div className="floating__panel" aria-hidden={!open} inert={!open}>
          <div className="floating__panel-head">
            <button onClick={() => changeOpen(false)} aria-label="Collapse menu"><X size={16} /></button>
          </div>
          <div className="floating__content">
            <div className="floating__items" ref={panel} onClick={event => {
              if (event.target instanceof Element && event.target.closest("[data-close-menu]")) changeOpen(false);
            }}>{children}</div>
          </div>
        </div>
        <button
          className="floating__bubble"
          aria-label={open ? "Move or collapse menu" : "Move or open menu"}
          aria-expanded={open}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={pointerCancelled}
          onLostPointerCapture={pointerCancelled}
          onKeyDown={keyboardToggle}
        >
          <ElasticBrandMark className="floating__feather" motion={featherMotion} />
        </button>
      </div>
    </div>
  );
}

function savedPosition(): Position {
  const fallback = { x: Math.max(20, window.innerWidth - 82), y: Math.max(20, window.innerHeight - 92) };
  const saved = localStorage.getItem("humanpenned-menu-position");
  if (!saved) return fallback;
  try {
    const value = JSON.parse(saved) as Position;
    if (!Number.isFinite(value.x) || !Number.isFinite(value.y)) return fallback;
    return constrain(value);
  } catch {
    return fallback;
  }
}

function constrain(position: Position): Position {
  const bounds = motionBounds();
  return {
    x: Math.min(Math.max(bounds.minX, position.x), bounds.maxX),
    y: Math.min(Math.max(bounds.minY, position.y), bounds.maxY),
  };
}

function motionBounds(): MotionBounds {
  return {
    minX: 12,
    maxX: Math.max(12, window.innerWidth - 68),
    minY: 12,
    maxY: Math.max(12, window.innerHeight - 68),
  };
}

function persistPosition(position: Position) {
  localStorage.setItem("humanpenned-menu-position", JSON.stringify(position));
}
