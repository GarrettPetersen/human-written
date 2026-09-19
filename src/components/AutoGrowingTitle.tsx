import { useEffect, useLayoutEffect, useRef } from "react";

type Props = {
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  onEnter: () => void;
  readOnly?: boolean;
};

export function AutoGrowingTitle({ value, onChange, onBlur, onEnter, readOnly = false }: Props) {
  const field = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => resize(field.current), [value]);

  useEffect(() => {
    function handleResize() {
      resize(field.current);
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  return (
    <textarea
      ref={field}
      className="page__title"
      value={value}
      rows={1}
      wrap="soft"
      placeholder="Untitled"
      aria-label="Document title"
      maxLength={180}
      readOnly={readOnly}
      onChange={(event) => onChange(event.target.value.replace(/[\r\n]+/g, " "))}
      onFocus={() => {
        if (value === "Untitled") onChange("");
      }}
      onBlur={onBlur}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onEnter();
      }}
    />
  );
}

function resize(field: HTMLTextAreaElement | null) {
  if (!field) return;
  field.style.height = "0";
  field.style.height = `${field.scrollHeight}px`;
}
