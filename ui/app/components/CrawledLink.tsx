// SEC MOD-1: the only way a crawled URL is rendered. An http: or https: URL (ui/lib/safe-url.ts)
// becomes a link that opens nothing with access to this page (rel="noopener noreferrer"); anything
// else, `javascript:` included, is shown as plain text and is never an href. The text is always a
// React text node, so markup in it is shown literally.
import { isHttpUrl } from "@/lib/safe-url";

export function CrawledLink({ url, children }: { url: string | null | undefined; children?: React.ReactNode }) {
  const text = children ?? url ?? "";
  if (isHttpUrl(url)) {
    return (
      <a href={url} rel="noopener noreferrer">
        {text}
      </a>
    );
  }
  return <span className="crawled-url">{text}</span>;
}
