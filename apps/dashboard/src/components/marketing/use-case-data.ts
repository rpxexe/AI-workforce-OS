import {
  BellRing,
  CalendarCheck,
  Filter,
  Globe,
  GraduationCap,
  Headset,
  MessageCircle,
  MessageSquareHeart,
  Package,
  Phone,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  ShoppingCart,
  Wrench,
  type LucideIcon,
} from "lucide-react";

export type Channel = "voice" | "whatsapp" | "web";
/** One turn: `at` is the second in the recording where it starts. */
export type Line = { at: number; from: "employee" | "customer"; text: string };
export type UseCase = { id: string; channel: Channel; industry: string; title: string; text: string; business: string; lines: Line[] };

export const CHANNEL: Record<Channel, { icon: LucideIcon; status: string }> = {
  voice: { icon: Phone, status: "Live call" },
  whatsapp: { icon: MessageCircle, status: "WhatsApp" },
  web: { icon: Globe, status: "Website chat" },
};

// Invented example conversations. A voice case plays public/audio/use-cases/<id>.mp3 when it exists, and its lines
// appear at their `at` seconds; without a file (and for chats) the same timing runs on a clock.
export const GROUPS: { id: string; label: string; cases: UseCase[] }[] = [
  {
    id: "win",
    label: "Win customers",
    cases: [
      {
        id: "lead-qualification",
        channel: "voice",
        industry: "Real estate",
        title: "Lead qualification",
        text: "Calls new leads your website sends in, asks your questions and sends qualified ones to your CRM.",
        business: "Skyline Homes",
        lines: [
          { at: 0, from: "employee", text: "Hi, this is Maya from Skyline Homes. You asked about our flats in Whitefield. Is this a good time?" },
          { at: 6, from: "customer", text: "Yes, go ahead." },
          { at: 8, from: "employee", text: "Are you looking for two or three bedrooms, and what budget do you have in mind?" },
          { at: 13, from: "customer", text: "Three bedrooms, around one crore." },
          { at: 16, from: "employee", text: "Two flats fit that. Shall I book a site visit this Saturday at 11?" },
          { at: 21, from: "customer", text: "Saturday works." },
          { at: 23, from: "employee", text: "Booked. I've sent the details to your phone, and our sales team has your notes." },
        ],
      },
      {
        id: "appointment-booking",
        channel: "whatsapp",
        industry: "Healthcare",
        title: "Appointment booking",
        text: "Books, moves and cancels appointments on the built-in calendar, by phone or WhatsApp.",
        business: "City Care Clinic",
        lines: [
          { at: 0, from: "customer", text: "Hi, I need to see a dermatologist this week." },
          { at: 3, from: "employee", text: "Sure. Dr. Rao has Thursday at 4:30 pm or Friday at 10:00 am. Which suits you?" },
          { at: 8, from: "customer", text: "Friday morning please." },
          { at: 10, from: "employee", text: "Done: Friday at 10:00 am with Dr. Rao. Reply here if you need to move it." },
          { at: 15, from: "customer", text: "Thank you!" },
        ],
      },
      {
        id: "enquiry-follow-up",
        channel: "voice",
        industry: "Education",
        title: "Enquiry follow-up",
        text: "Answers course questions from your documents and follows up until the applicant decides.",
        business: "Northbridge Academy",
        lines: [
          { at: 0, from: "employee", text: "Hello, this is Northbridge Academy. You downloaded our data science brochure. Any questions I can answer?" },
          { at: 6, from: "customer", text: "Is there a weekend batch?" },
          { at: 8, from: "employee", text: "Yes. It starts on the 15th, Saturdays and Sundays from 10 to 1." },
          { at: 13, from: "customer", text: "And the fee?" },
          { at: 15, from: "employee", text: "85,000 rupees, payable in three parts. Shall I hold a seat while you decide?" },
          { at: 21, from: "customer", text: "Yes, hold one." },
          { at: 23, from: "employee", text: "Done. I'll call you on Friday to confirm." },
        ],
      },
      {
        id: "cart-recovery",
        channel: "whatsapp",
        industry: "E-commerce",
        title: "Abandoned cart recovery",
        text: "When your store sends us an abandoned cart, it reaches the shopper and answers what stopped them.",
        business: "Loom & Thread",
        lines: [
          { at: 0, from: "employee", text: "Hi Neha, you left a linen kurta in your cart. Can I help with anything?" },
          { at: 4, from: "customer", text: "Is it true to size?" },
          { at: 6, from: "employee", text: "It runs slightly large; most customers pick one size down. Shall I switch it to M?" },
          { at: 11, from: "customer", text: "Yes please." },
          { at: 13, from: "employee", text: "Switched to M. Here is your cart link to finish whenever you're ready." },
        ],
      },
    ],
  },
  {
    id: "keep",
    label: "Keep customers",
    cases: [
      {
        id: "kyc-onboarding",
        channel: "voice",
        industry: "Banking",
        title: "KYC and onboarding follow-up",
        text: "Calls customers who started signing up, says what is still missing and follows up until it is done.",
        business: "Northstar Bank",
        lines: [
          { at: 0, from: "employee", text: "Hello, this is Northstar Bank. Your account opening is almost done; we still need your address proof." },
          { at: 6, from: "customer", text: "Which documents work?" },
          { at: 8, from: "employee", text: "A utility bill, a rent agreement or your passport. You can upload it in the app." },
          { at: 13, from: "customer", text: "I'll do it tonight." },
          { at: 15, from: "employee", text: "Great. I'll check tomorrow morning and call only if something is missing." },
        ],
      },
      {
        id: "renewals",
        channel: "voice",
        industry: "Insurance",
        title: "Renewals and payments",
        text: "Reminds customers before a renewal or due date and answers questions about it.",
        business: "Shield Insurance",
        lines: [
          { at: 0, from: "employee", text: "Hello Mr. Kumar, this is Shield Insurance. Your motor policy renews on the 20th. Shall I go over the premium?" },
          { at: 6, from: "customer", text: "Yes, has it gone up?" },
          { at: 8, from: "employee", text: "It's 9,840 rupees this year, 4% more, because the car's insured value went up." },
          { at: 13, from: "customer", text: "Can I pay in parts?" },
          { at: 15, from: "employee", text: "Yes, in two parts. I'm sending the payment link by SMS now." },
          { at: 20, from: "customer", text: "Okay, thanks." },
        ],
      },
      {
        id: "visit-reminders",
        channel: "voice",
        industry: "Healthcare",
        title: "Reminders and rebooking",
        text: "Emails a reminder before each visit and rebooks when the customer replies or calls.",
        business: "Smile Dental",
        lines: [
          { at: 0, from: "customer", text: "Hi, I got your reminder email. I can't make tomorrow at 3." },
          { at: 4, from: "employee", text: "No problem. I can move you to Thursday at 3 pm or Friday at 11 am." },
          { at: 9, from: "customer", text: "Thursday at 3." },
          { at: 11, from: "employee", text: "Moved to Thursday at 3 pm. A new confirmation is on its way by email." },
        ],
      },
      {
        id: "feedback",
        channel: "voice",
        industry: "Hospitality",
        title: "Feedback calls",
        text: "Asks how a stay or visit went and passes unhappy customers to your team.",
        business: "Harbour Hotel",
        lines: [
          { at: 0, from: "employee", text: "Hi, this is Harbour Hotel. How was your stay last weekend?" },
          { at: 4, from: "customer", text: "The room was great, but check-in took forty minutes." },
          { at: 9, from: "employee", text: "I'm sorry about that. I'm passing it to our front office manager, who will call you today." },
          { at: 15, from: "customer", text: "Okay, thanks." },
        ],
      },
    ],
  },
  {
    id: "support",
    label: "Support",
    cases: [
      {
        id: "payments-support",
        channel: "web",
        industry: "Fintech",
        title: "Front desk, day and night",
        text: "Answers every call and chat, with answers drawn from your own knowledge.",
        business: "PayEase",
        lines: [
          { at: 0, from: "customer", text: "My UPI payment failed but the money was deducted." },
          { at: 4, from: "employee", text: "Sorry about that. Failed payments are refunded automatically within 3 working days." },
          { at: 9, from: "customer", text: "It's been 2 days." },
          { at: 11, from: "employee", text: "Then it should arrive by tomorrow. If it doesn't, reply here and I'll raise it with our team." },
        ],
      },
      {
        id: "order-questions",
        channel: "whatsapp",
        industry: "E-commerce",
        title: "Order and delivery questions",
        text: "Looks up orders through your API and explains where things are.",
        business: "Freshkart",
        lines: [
          { at: 0, from: "customer", text: "Where is my order 48213?" },
          { at: 3, from: "employee", text: "It left our warehouse this morning and arrives today by 7 pm." },
          { at: 7, from: "customer", text: "Can it come after 6?" },
          { at: 9, from: "employee", text: "I've added a note for the delivery partner to come after 6 pm." },
        ],
      },
      {
        id: "it-triage",
        channel: "voice",
        industry: "IT support",
        title: "First-line triage",
        text: "Collects the details, solves common issues and hands the rest to your team.",
        business: "Helix IT",
        lines: [
          { at: 0, from: "customer", text: "My laptop won't connect to the office VPN." },
          { at: 4, from: "employee", text: "Let's check. Is your VPN app on version 5.2?" },
          { at: 7, from: "customer", text: "It says 5.0." },
          { at: 9, from: "employee", text: "That's likely the cause. I've sent you the update link; restart after installing." },
          { at: 15, from: "customer", text: "Done. It still fails." },
          { at: 17, from: "employee", text: "I'm handing this to an engineer with everything we tried. They'll call you in 10 minutes." },
        ],
      },
      {
        id: "callbacks",
        channel: "voice",
        industry: "Utilities",
        title: "Scheduled callbacks",
        text: "Takes a number and calls back at the time the customer picked.",
        business: "Metro Power",
        lines: [
          { at: 0, from: "employee", text: "Hello, this is Metro Power calling back at 5 pm, as you asked. You had a question about your bill?" },
          { at: 6, from: "customer", text: "Yes, it doubled this month." },
          { at: 9, from: "employee", text: "Last month's reading was estimated, so this bill includes the difference." },
          { at: 14, from: "customer", text: "Ah, that makes sense." },
          { at: 16, from: "employee", text: "Next month's bill will be back to normal." },
        ],
      },
    ],
  },
];

export const ALL = GROUPS.flatMap((g) => g.cases.map((c) => ({ ...c, group: g.id })));

/** One icon per case, for the use-case cards and the Solutions menu. */
export const CASE_ICON: Record<string, LucideIcon> = {
  "lead-qualification": Filter,
  "appointment-booking": CalendarCheck,
  "enquiry-follow-up": GraduationCap,
  "cart-recovery": ShoppingCart,
  "kyc-onboarding": ShieldCheck,
  renewals: RefreshCw,
  "visit-reminders": BellRing,
  feedback: MessageSquareHeart,
  "payments-support": Headset,
  "order-questions": Package,
  "it-triage": Wrench,
  callbacks: PhoneCall,
};

export const findCase = (id: string) => ALL.find((c) => c.id === id);
