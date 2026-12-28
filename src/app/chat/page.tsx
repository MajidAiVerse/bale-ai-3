import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import ChatClient from "./ChatClient";

export const metadata = { title: "گفتگو · دستیار من" };
export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const user = await currentUser();
  if (!user) redirect("/login");
  return <ChatClient userName={user.name} />;
}
