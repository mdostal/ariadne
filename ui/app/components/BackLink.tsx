// The one back link of a page (pass 1, option C): it replaces the breadcrumb. It names its parent ("Sets",
// "fixture · signed-out", "desktop · States", "Flows", "Jobs"); a screen reader hears "Back to <parent>".
import { Icon } from "./Icon";

export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <a className="back" href={href} data-back>
      <Icon name="chevron-left" size={16} />
      <span className="sr-only">Back to </span>
      {label}
    </a>
  );
}
