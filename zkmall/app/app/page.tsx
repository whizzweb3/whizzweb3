import { Providers } from "../providers";
import { SendFlow } from "@/components/SendFlow";

export const metadata = { title: "Send — ZKmall" };

export default function AppPage() {
  return (
    <section className="section app-section">
      <div className="wrap"><Providers><SendFlow /></Providers></div>
    </section>
  );
}
