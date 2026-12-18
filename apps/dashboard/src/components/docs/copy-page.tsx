"use client";

import { Check, ChevronDown, Copy, FileText, Link2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ClaudeIcon, OpenAIIcon, PerplexityIcon } from "@/components/docs/brand-icons";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";

/** "Copy page" with the usual options: the page as Markdown, the Markdown itself, or asking an AI assistant about it. */
export function CopyPage({ markdownPath }: { markdownPath: string }) {
  const [copied, setCopied] = useState(false);
  const markdownUrl = () => new URL(markdownPath, window.location.origin).toString();
  const ask = (base: string) => `${base}${encodeURIComponent(`Read ${markdownUrl()} so I can ask questions about it.`)}`;

  const copyMarkdown = async () => {
    try {
      const text = await (await fetch(markdownPath)).text();
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      toast.success("Page copied as Markdown");
    } catch {
      toast.error("The page could not be copied");
    }
  };
  const copyLink = async () => {
    await navigator.clipboard.writeText(window.location.href.split("#")[0]!);
    toast.success("Link copied");
  };
  const open = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

  return (
    <ButtonGroup>
      <Button variant="outline" size="sm" onClick={copyMarkdown}>
        {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        Copy page
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm" aria-label="More ways to use this page">
            <ChevronDown aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuItem onSelect={copyMarkdown}>
            <Copy aria-hidden />
            Copy page as Markdown
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open(markdownPath)}>
            <FileText aria-hidden />
            View as Markdown
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={copyLink}>
            <Link2 aria-hidden />
            Copy link
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => open(ask("https://chatgpt.com/?hints=search&q="))}>
            <OpenAIIcon />
            Open in ChatGPT
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open(ask("https://claude.ai/new?q="))}>
            <ClaudeIcon />
            Open in Claude
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => open(ask("https://www.perplexity.ai/search/new?q="))}>
            <PerplexityIcon />
            Open in Perplexity
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}
