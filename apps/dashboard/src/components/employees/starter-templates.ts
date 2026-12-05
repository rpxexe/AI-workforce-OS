import { CalendarCheck, Headset, PhoneOutgoing, PhoneIncoming, UserSearch, type LucideIcon } from "lucide-react";

/** One-click starting descriptions for the Describe card, so a newcomer does not face an empty box. */
export const STARTER_TEMPLATES: { label: string; icon: LucideIcon; text: string }[] = [
  {
    label: "Receptionist",
    icon: PhoneIncoming,
    text: "A friendly receptionist who answers calls and chats for our business, tells callers our opening hours, services and prices, takes messages, and hands the conversation to a person when someone asks for one.",
  },
  {
    label: "Appointment booker",
    icon: CalendarCheck,
    text: "Books, reschedules and cancels appointments on our calendar. Asks for the customer's name, phone number and preferred date and time, confirms the booking, and sends a reminder by SMS or WhatsApp.",
  },
  {
    label: "Sales caller",
    icon: PhoneOutgoing,
    text: "Calls leads from our call list, introduces our product in a short and polite way, answers questions from our price list, captures interested leads with their budget and location, and schedules a callback when they are busy.",
  },
  {
    label: "Support agent",
    icon: Headset,
    text: "Answers customer questions about orders, returns and refunds from our help documents, stays calm with upset customers, and hands over to a person when it cannot solve the problem.",
  },
  {
    label: "Lead qualifier",
    icon: UserSearch,
    text: "Chats with website visitors, finds out what they need, their budget and timeline, saves them as a lead with their contact details, and books a meeting with our sales team for good leads.",
  },
];
