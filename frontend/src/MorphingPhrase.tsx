import { useEffect, useRef } from "react";

export default function MorphingPhrase({
  word,
  paused,
}: {
  word: string;
  paused: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const previous = useRef(word);
  useEffect(() => {
    const root = element.current!;
    const display = canvas.current!;
    const from = previous.current;
    previous.current = word;
    root.dataset.ready = "false";
    root.style.width = "";
    if (paused) return;
    const output = display.getContext("2d");
    const source = document.createElement("canvas");
    const ink = source.getContext("2d");
    const pixels = document.createElement("canvas");
    const blocks = pixels.getContext("2d");
    if (!output || !ink || !blocks) return;
    let frame = 0;
    let start: number | null = null;
    let progress = from === word ? 1 : 0;
    let fontSize = 0;
    let font = "";
    let color = "";
    let spacing = "";
    let fromWidth = 0;
    let toWidth = 0;
    const dpr = window.devicePixelRatio || 1;
    function measure() {
      const style = getComputedStyle(root);
      fontSize = parseFloat(style.fontSize) || 60;
      font = `${style.fontWeight || 650} ${fontSize}px ${style.fontFamily || "sans-serif"}`;
      color = style.color;
      spacing = style.letterSpacing;
      ink!.font = font;
      ink!.letterSpacing = spacing;
      fromWidth = ink!.measureText(from).width;
      toWidth = ink!.measureText(word).width;
    }
    function draw(value: number) {
      const eased =
        value < 0.5 ? 4 * value ** 3 : 1 - (-2 * value + 2) ** 3 / 2;
      const width = fromWidth + (toWidth - fromWidth) * eased;
      const text = value < 0.5 ? from : word;
      const actualWidth = ink!.measureText(text).width;
      const height = fontSize * 1.15;
      const block =
        1 +
        Math.round(
          (Math.max(2, Math.round(fontSize / 8)) - 1) *
            Math.sin(Math.PI * value),
        );
      source.width = Math.max(1, Math.ceil(actualWidth * dpr));
      source.height = Math.ceil(height * dpr);
      ink!.setTransform(dpr, 0, 0, dpr, 0, 0);
      ink!.font = font;
      ink!.letterSpacing = spacing;
      ink!.fillStyle = color;
      ink!.textAlign = "center";
      ink!.textBaseline = "alphabetic";
      const metrics = ink!.measureText(text);
      const ascent = metrics.fontBoundingBoxAscent ?? fontSize * 0.8;
      const descent = metrics.fontBoundingBoxDescent ?? fontSize * 0.2;
      ink!.fillText(
        text,
        actualWidth / 2,
        (height - ascent - descent) / 2 + ascent,
      );
      display.width = Math.max(1, Math.ceil(width * dpr));
      display.height = source.height;
      output!.clearRect(0, 0, display.width, display.height);
      output!.imageSmoothingEnabled = block === 1;
      if (block === 1)
        output!.drawImage(source, 0, 0, display.width, display.height);
      else {
        pixels.width = Math.max(1, Math.ceil(display.width / block));
        pixels.height = Math.max(1, Math.ceil(display.height / block));
        blocks!.drawImage(source, 0, 0, pixels.width, pixels.height);
        output!.drawImage(
          pixels,
          0,
          0,
          pixels.width,
          pixels.height,
          0,
          0,
          display.width,
          display.height,
        );
      }
      root.style.width = `${width}px`;
      root.dataset.block = String(block);
      root.dataset.ready = "true";
    }
    function tick(time: number) {
      start ??= time;
      progress = Math.min(1, (time - start) / 650);
      draw(progress);
      if (progress < 1) frame = window.requestAnimationFrame(tick);
    }
    function resize() {
      measure();
      draw(progress);
    }
    measure();
    draw(progress);
    if (progress < 1) frame = window.requestAnimationFrame(tick);
    window.addEventListener("resize", resize);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [word, paused]);
  return (
    <span
      className="hero-morph"
      ref={element}
      data-testid="rotating-phrase"
      data-ready="false"
      aria-hidden="true"
    >
      <span className="hero-morph-text">{word}</span>
      <canvas ref={canvas} aria-hidden="true" />
    </span>
  );
}
