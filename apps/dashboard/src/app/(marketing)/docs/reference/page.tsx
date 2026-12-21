import { redirect } from "next/navigation";

// The reference used to be one page; it is one page per API area now.
export default function ReferencePage() {
  redirect("/docs/api/employees");
}
