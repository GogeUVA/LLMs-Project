import { useEffect, useId, useRef, type ReactNode } from "react";
import { landingLocations } from "./landingLocations";
import {
  createOrbitLayout,
  orbitCardPosition,
  stabilizeOrbitLayout,
} from "./orbitGeometry";

export default function OrbitCarousel({
  paused,
  children,
}: {
  paused: boolean;
  children: ReactNode;
}) {
  const clipId = useId();
  const stage = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const phase = useRef(0);
  useEffect(() => {
    const root = stage.current!;
    const center = content.current!;
    const cards = [...root.querySelectorAll<HTMLAnchorElement>(".orbit-card")];
    let layout: ReturnType<typeof createOrbitLayout>;
    let active: number | null = null;
    let velocity = 0;
    let lastTime: number | null = null;
    let frame = 0;
    let dragged = 0;
    let pointer: {
      id: number;
      x: number;
      y: number;
      time: number;
      horizontal: boolean;
    } | null = null;
    function paint() {
      cards.forEach((card, index) => {
        const position = orbitCardPosition(
          index,
          phase.current,
          cards.length,
          layout,
        );
        const selected = index === active;
        const scale = position.scale * (selected ? 1.12 : 1);
        card.style.transform = `translate(${position.x.toFixed(1)}px, ${position.y.toFixed(1)}px) scale(${scale.toFixed(3)})`;
        card.style.zIndex = String(selected ? 300 : position.zIndex);
        card.style.opacity = String(selected ? 1 : position.opacity);
        card.style.filter = selected
          ? "none"
          : `blur(${position.blur.toFixed(1)}px) saturate(${position.saturation.toFixed(2)})`;
        card.toggleAttribute("data-active", selected);
      });
    }
    function measure() {
      const rect = root.getBoundingClientRect();
      const width = root.clientWidth;
      const height = root.clientHeight;
      const protectedElements =
        center.querySelectorAll<HTMLElement>("[data-orbit-clear]");
      const bounds = protectedElements.length
        ? [...protectedElements].flatMap((element) => {
            if (element.tagName === "A")
              return [element.getBoundingClientRect()];
            const range = document.createRange();
            range.selectNodeContents(element);
            return [...range.getClientRects()];
          })
        : [center.getBoundingClientRect()];
      layout = createOrbitLayout(
        width,
        height,
        bounds.map((bounds) => ({
          left: bounds.left - rect.left - width / 2,
          right: bounds.right - rect.left - width / 2,
          top: bounds.top - rect.top - height / 2,
          bottom: bounds.bottom - rect.top - height / 2,
        })),
        cards.length,
      );
      layout = stabilizeOrbitLayout(layout, width, height);
      cards.forEach((card, index) => {
        const ratio = [0.8, 1.3, 1][index % 3];
        card.style.width = `${layout.cardWidth * Math.max(1, ratio)}px`;
        card.style.height = `${layout.cardWidth / Math.min(1, ratio)}px`;
      });
      paint();
    }
    function tick(time: number) {
      const elapsed =
        lastTime === null ? 1 : Math.min(4, (time - lastTime) / 16);
      lastTime = time;
      if (!pointer) {
        const target = active === null ? 0.0022 : 0;
        velocity +=
          (target - velocity) *
          (1 - Math.pow(active === null ? 0.975 : 0.88, elapsed));
        phase.current += velocity * elapsed;
      }
      paint();
      frame = window.requestAnimationFrame(tick);
    }
    const abort = new AbortController();
    const options = { signal: abort.signal };
    cards.forEach((card, index) => {
      card.addEventListener(
        "pointerenter",
        (event) => {
          if (event.pointerType === "touch" || pointer) return;
          active = index;
          paint();
        },
        options,
      );
      card.addEventListener(
        "pointerleave",
        () => {
          active = null;
          paint();
        },
        options,
      );
      card.addEventListener(
        "focus",
        () => {
          active = index;
          phase.current = (-index / cards.length) * Math.PI * 2;
          velocity = 0;
          paint();
        },
        options,
      );
      card.addEventListener(
        "blur",
        () => {
          active = null;
          paint();
        },
        options,
      );
    });
    root.addEventListener(
      "pointerdown",
      (event) => {
        if (event.button !== 0 || center.contains(event.target as Node)) return;
        pointer = {
          id: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          time: performance.now(),
          horizontal: event.pointerType !== "touch",
        };
        dragged = 0;
        root.setAttribute("data-dragging", "");
      },
      options,
    );
    window.addEventListener(
      "pointermove",
      (event) => {
        if (!pointer || pointer.id !== event.pointerId) return;
        const dx = event.clientX - pointer.x;
        const dy = event.clientY - pointer.y;
        if (!pointer.horizontal) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) <= 6) return;
          if (Math.abs(dy) >= Math.abs(dx)) {
            pointer = null;
            root.removeAttribute("data-dragging");
            return;
          }
          pointer.horizontal = true;
        }
        const now = performance.now();
        const movement = dx / (1.2 * layout.radiusX);
        phase.current += movement;
        velocity = (movement / Math.max(8, now - pointer.time)) * 16;
        dragged += Math.abs(dx);
        pointer.x = event.clientX;
        pointer.y = event.clientY;
        pointer.time = now;
        active = null;
        paint();
      },
      options,
    );
    function release() {
      pointer = null;
      root.removeAttribute("data-dragging");
    }
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("blur", release, options);
    root.addEventListener(
      "click",
      (event) => {
        if (dragged > 6) {
          event.preventDefault();
          event.stopPropagation();
          dragged = 0;
        }
      },
      { ...options, capture: true },
    );
    root.addEventListener(
      "dragstart",
      (event) => event.preventDefault(),
      options,
    );
    window.addEventListener("resize", measure, options);
    measure();
    if (!paused) frame = window.requestAnimationFrame(tick);
    return () => {
      abort.abort();
      window.cancelAnimationFrame(frame);
    };
  }, [paused]);
  return (
    <div className="orbit-stage" ref={stage} data-paused={String(paused)}>
      <div
        className="orbit-ring"
        aria-label="Food spots on Grounds"
        role="region"
        data-paused={String(paused)}
      >
        {landingLocations.map((location, index) => (
          <a
            className="orbit-card"
            href="#chat"
            key={location.name}
            draggable={false}
            aria-label={`Open meal chat — ${location.name}`}
          >
            <span className="orbit-art">
              <svg
                viewBox={location.box}
                role="img"
                aria-label={location.name}
                preserveAspectRatio="xMidYMid meet"
              >
                <defs>
                  <clipPath id={`${clipId}-${index}`}>
                    <rect
                      x={Number(location.box.split(" ")[0])}
                      y={Number(location.box.split(" ")[1])}
                      width={Number(location.box.split(" ")[2])}
                      height={Number(location.box.split(" ")[3])}
                    />
                  </clipPath>
                </defs>
                <image
                  clipPath={`url(#${clipId}-${index})`}
                  href="/images/meal-exchange-logos.png"
                  width="2746"
                  height="1530"
                />
              </svg>
            </span>
            <span className="orbit-open" aria-hidden="true">
              Try Now
            </span>
          </a>
        ))}
      </div>
      <div className="orbit-content" ref={content}>
        {children}
      </div>
    </div>
  );
}
