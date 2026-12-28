import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { pool } from "@/db";
import SetupWizard from "./SetupWizard";

export const metadata = { title: "راه‌اندازی · دستیار من" };
export const dynamic = "force-dynamic";

export default async function SetupPage() {
  const user = await currentUser();
  if (user && user.role === "ADMIN") redirect("/admin");

  let adminExists = false;
  try {
    const res = await pool.query<{ count: string }>("select count(*)::text as count from users");
    adminExists = Number(res.rows[0]?.count ?? 0) > 0;
  } catch {
    adminExists = false;
  }

  return <SetupWizard adminExists={adminExists} />;
}
