import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import AdminClient from "./AdminClient";

export const metadata = { title: "مدیریت · دستیار من" };
export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  if (user.role !== "ADMIN") redirect("/chat");
  return <AdminClient />;
}
