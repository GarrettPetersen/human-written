import { useEffect, useLayoutEffect, useRef, useState } from "react";
import featherPaths from "../../design/logo/feather-paths.json";
import {
  deformFeatherPoint,
  featherDistanceFromCenter,
  type FeatherPoint,
  type SpinDirection,
} from "../lib/elasticFeather";

type BrandProps = {
  className?: string;
};

type FeatherMotion = "idle" | "opening" | "closing";
type SampledFeather = { paths: FeatherPoint[][]; maximumDistance: number };

export function BrandWordmark({ className }: BrandProps) {
  return <span className={brandClass("brand-wordmark", className)} aria-hidden="true" />;
}

export function BrandMark({ className }: BrandProps) {
  return <span className={brandClass("brand-mark", className)} aria-hidden="true" />;
}

export function ElasticBrandMark({ className, motion }: BrandProps & { motion: FeatherMotion }) {
  const sourcePaths = useRef<Array<SVGPathElement | null>>([]);
  const animatedPaths = useRef<Array<SVGPathElement | null>>([]);
  const samples = useRef<SampledFeather | null>(null);
  const [animating, setAnimating] = useState(false);
  const baseTransform = "rotate(8 48 78) scale(.08 .13)";

  useLayoutEffect(() => {
    const counts = [18, 180, 220];
    const paths = sourcePaths.current.map((path, index) => {
      if (!path) throw new Error("The elastic feather source path was not mounted.");
      return samplePath(path, counts[index]);
    });
    const maximumDistance = Math.max(...paths.flat().map((point) => featherDistanceFromCenter(point)));
    samples.current = { paths, maximumDistance };
  }, []);

  useEffect(() => {
    if (motion === "idle") return;
    const sampled = samples.current;
    if (!sampled) throw new Error("The elastic feather geometry was not sampled.");
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setAnimating(false);
      return;
    }

    const duration = motion === "opening" ? 620 : 590;
    const direction = motion === "opening" ? 1 : -1;
    let frame = 0;
    const startedAt = performance.now();
    writeWarpedPaths(animatedPaths.current, sampled, 0, direction);
    setAnimating(true);

    const animate = (now: number) => {
      const progress = Math.min(1, (now - startedAt) / duration);
      writeWarpedPaths(animatedPaths.current, sampled, progress, direction);
      if (progress < 1) {
        frame = window.requestAnimationFrame(animate);
      } else {
        setAnimating(false);
      }
    };
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [motion]);

  return (
    <svg
      className={brandClass("elastic-brand-mark", className)}
      viewBox="10 7 73 139"
      aria-hidden="true"
    >
      <g opacity={animating ? 0 : 1}>
        {featherPaths.map((path, index) => (
          <g transform={baseTransform} key={index}>
            <path
              d={path}
              ref={(node) => { sourcePaths.current[index] = node; }}
            />
          </g>
        ))}
      </g>
      <g opacity={animating ? 1 : 0}>
        {featherPaths.map((_, index) => (
          <path
            d=""
            key={index}
            ref={(node) => { animatedPaths.current[index] = node; }}
          />
        ))}
      </g>
    </svg>
  );
}

function samplePath(path: SVGPathElement, count: number): FeatherPoint[] {
  const length = path.getTotalLength();
  return Array.from({ length: count }, (_, index) => {
    const point = path.getPointAtLength(length * index / count);
    return transformFeatherPoint(point.x, point.y);
  });
}

function transformFeatherPoint(x: number, y: number): FeatherPoint {
  const scaledX = x * .08;
  const scaledY = y * .13;
  const radians = 8 * Math.PI / 180;
  const dx = scaledX - 48;
  const dy = scaledY - 78;
  return {
    x: 48 + dx * Math.cos(radians) - dy * Math.sin(radians),
    y: 78 + dx * Math.sin(radians) + dy * Math.cos(radians),
  };
}

function writeWarpedPaths(
  targets: Array<SVGPathElement | null>,
  feather: SampledFeather,
  progress: number,
  direction: SpinDirection,
) {
  feather.paths.forEach((points, index) => {
    const target = targets[index];
    if (!target) throw new Error("The elastic feather target path was not mounted.");
    target.setAttribute("d", polygonPath(points.map((point) =>
      deformFeatherPoint(point, feather.maximumDistance, progress, direction),
    )));
  });
}

function polygonPath(points: FeatherPoint[]): string {
  return `${points.map((point, index) => `${index === 0 ? "M" : "L"}${round(point.x)} ${round(point.y)}`).join("")}Z`;
}

function round(value: number): number {
  return Number(value.toFixed(2));
}

function brandClass(base: string, className?: string): string {
  return className ? `${base} ${className}` : base;
}
