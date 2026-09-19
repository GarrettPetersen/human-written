import { Moon, Sun } from "lucide-react";

export function ThemeToggle({ dark, onToggle }: { dark: boolean; onToggle: () => void }) {
  const Icon = dark ? Sun : Moon;
  return (
    <button className="icon-button" onClick={onToggle} aria-label={dark ? "Use light mode" : "Use dark mode"}>
      <Icon size={17} strokeWidth={1.7} />
    </button>
  );
}
