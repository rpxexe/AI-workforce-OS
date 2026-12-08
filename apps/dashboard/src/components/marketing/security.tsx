import { Building2, Eraser, FileClock, KeyRound, LockKeyhole, ShieldCheck, type LucideIcon } from "lucide-react";
import { MarginLayout, SectionHeading } from "@/components/marketing/section-heading";

// Only what the product does today. No certifications are claimed.
const POINTS: { icon: LucideIcon; title: string; text: string }[] = [
  { icon: Building2, title: "Your data stays yours", text: "Every record belongs to one organization, and no other organization can read it." },
  { icon: LockKeyhole, title: "Sealed provider keys", text: "Keys you connect are encrypted at rest and never shown again, not even to you." },
  { icon: KeyRound, title: "Scoped API keys", text: "Each key is limited to one workspace and the scopes you give it." },
  { icon: ShieldCheck, title: "Signed webhooks", text: "Every delivery carries a signature your code can verify." },
  { icon: FileClock, title: "Audit logs", text: "Tool calls, provider changes and admin actions are logged." },
  { icon: Eraser, title: "Memory you control", text: "Review, edit or clear what an employee remembers about a customer." },
];

export function Security() {
  return (
    <MarginLayout id="security" heading={<SectionHeading lead="Private" rest="by design." text="Built for teams that answer customers with real names, numbers and orders." />}>
      <ul className="grid gap-x-10 border-t sm:grid-cols-2">
        {POINTS.map((p) => (
          <li key={p.title} className="flex flex-col gap-1.5 border-b py-6">
            <h3 className="flex items-center gap-2.5 font-semibold tracking-tight">
              <p.icon className="size-4 text-muted-foreground" />
              {p.title}
            </h3>
            <p className="text-sm text-pretty text-muted-foreground">{p.text}</p>
          </li>
        ))}
      </ul>
    </MarginLayout>
  );
}
