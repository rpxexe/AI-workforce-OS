"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApi } from "@/lib/api";
import { parseTags } from "@/lib/tags";

/** Edits an employee's tags (admins). `onSaved` gets the tags as the server stored them. */
export function TagsDialog({ open, onOpenChange, path, name, tags, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The employee's API path, e.g. /workspaces/<ws>/employees/<id>. */
  path: string;
  name: string;
  tags: string[];
  onSaved: (tags: string[]) => void;
}) {
  const api = useApi();
  const [text, setText] = useState(tags.join(", "));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const saved = await api<{ tags: string[] }>(`${path}/tags`, { method: "PUT", body: { tags: parseTags(text) }, toast: "Tags saved" });
      onSaved(saved.tags);
      onOpenChange(false);
    } catch {
      // The toast in useApi says why.
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) setText(tags.join(", "));
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Tags for {name}</DialogTitle>
          <DialogDescription>Group employees on the Employees page. Tags do not change how the employee works.</DialogDescription>
        </DialogHeader>
        <Field>
          <FieldLabel htmlFor="employee-tags">Tags</FieldLabel>
          <Input id="employee-tags" value={text} onChange={(e) => setText(e.target.value)} placeholder="sales, hindi, vip" maxLength={400} />
          <FieldDescription>Separate tags with commas. Up to 10, each up to 32 characters.</FieldDescription>
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={save} disabled={saving}>
            Save tags
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
