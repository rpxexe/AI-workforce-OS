import { DocsSidebar } from "@/components/docs/docs-sidebar";
import { docsSite, searchIndex } from "@/lib/docs-site";

// The docs' frame, like shadcn's: the page list on the left, the page (with its own "On this page") on the right.
export default function DocsLayout({ children }: LayoutProps<"/docs">) {
  const { groups } = docsSite();
  return (
    <div className="mx-auto grid max-w-7xl gap-8 px-4 pt-8 pb-24 lg:grid-cols-[14rem_minmax(0,1fr)] lg:gap-10">
      <DocsSidebar groups={groups} entries={searchIndex()} />
      <div className="min-w-0">{children}</div>
    </div>
  );
}
