import { CalendarDays } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";

const bookingUrl = process.env.NEXT_PUBLIC_DEMO_BOOKING_URL;
const contactEmail = process.env.NEXT_PUBLIC_CONTACT_EMAIL;

/** Book a demo: the booking page (e.g. Cal.com) in a dialog, or an email link when no booking URL is set. */
export function DemoButton({ variant = "outline", size, className }: Pick<React.ComponentProps<typeof Button>, "variant" | "size" | "className">) {
  if (!bookingUrl)
    return (
      <Button variant={variant} size={size} className={className} asChild>
        <a href={contactEmail ? `mailto:${contactEmail}?subject=Avoxbot%20demo` : "/sign-up"}>Book a demo</a>
      </Button>
    );
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant={variant} size={size} className={className}>
          Book a demo
        </Button>
      </DialogTrigger>
      <DialogContent className="flex h-[85svh] font-mono max-w-[calc(100%-2rem)] flex-col gap-4 sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CalendarDays className="size-4" /> Book a demo
          </DialogTitle>
          <DialogDescription>Pick a time and we will walk you through Avoxbot.</DialogDescription>
        </DialogHeader>
        <iframe src={bookingUrl} title="Book a demo" className="min-h-0 flex-1 rounded-md border bg-background" />
      </DialogContent>
    </Dialog>
  );
}
