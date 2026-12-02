import { Mail, MessageCircle, MessagesSquare, Phone, type LucideIcon } from "lucide-react";

export type ChannelLine = { from: "customer" | "employee"; text: string };

/** The four channels, with the sample exchange the hero and the channels section show (illustrative, not real data). */
export const CHANNELS: { id: string; name: string; icon: LucideIcon; meta: string; description: string; step: string; lines: ChannelLine[] }[] = [
  {
    id: "voice",
    name: "Voice",
    icon: Phone,
    meta: "Inbound call",
    description: "Answers and places phone calls in a natural voice, lets callers interrupt, and keeps a full transcript.",
    step: "Checked the calendar",
    lines: [
      { from: "customer", text: "Hi, I'd like to book a cleaning for next week." },
      { from: "employee", text: "Of course. Last time you preferred mornings. Does Tuesday at 9 work?" },
    ],
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    icon: MessageCircle,
    meta: "WhatsApp message",
    description: "Replies to text, voice notes, documents and locations on your own WhatsApp number.",
    step: "Rescheduled the appointment",
    lines: [
      { from: "customer", text: "Can I move Tuesday's appointment to Thursday?" },
      { from: "employee", text: "Done. You're booked for Thursday at 9. I've sent the confirmation by email too." },
    ],
  },
  {
    id: "webchat",
    name: "Web chat",
    icon: MessagesSquare,
    meta: "Website visitor",
    description: "A chat widget for your website that streams answers from your own knowledge, with sources.",
    step: "Searched knowledge · 2 sources",
    lines: [
      { from: "customer", text: "Do you take insurance?" },
      { from: "employee", text: "Yes. We accept most major plans. Here's the list from our policy page." },
    ],
  },
  {
    id: "email",
    name: "Email",
    icon: Mail,
    meta: "Email thread",
    description: "Answers your inbox in the same thread, and hands the hard ones to a person on your team.",
    step: "Handed to Billing",
    lines: [
      { from: "customer", text: "I was charged twice for my last visit." },
      { from: "employee", text: "Sorry about that. I've passed this to our billing team, and they'll reply today." },
    ],
  },
];
