import type { AssistantBrand } from "../lib/reviewHandoff";

export function AssistantLogo({ brand }: { brand: AssistantBrand }) {
  return <span className={`assistant-logo assistant-logo--${brand}`} aria-hidden="true" />;
}
