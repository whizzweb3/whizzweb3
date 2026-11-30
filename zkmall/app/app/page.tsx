import { Providers } from "../providers";
import { SendFlow } from "@/components/SendFlow";
import { PreviewPanel } from "@/components/PreviewNotice";
import { isPreview } from "@/lib/preview";

export const metadata = { title: "Send — ZKmall" };

export default function AppPage() {
  return (
    <section className="section app-section">
      <div className="wrap">{isPreview ? <div className="wrap narrow"><PreviewPanel title="Send" /></div> : <Providers><SendFlow /></Providers>}</div>
    </section>
  );
}
