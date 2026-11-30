import { Activity } from "@/components/Activity";
import { PreviewPanel } from "@/components/PreviewNotice";
import { isPreview } from "@/lib/preview";

export const metadata = { title: "Activity — ZKmall" };

export default function ActivityPage() {
  return <section className="section app-section"><div className="wrap narrow">{isPreview ? <PreviewPanel title="Activity" /> : <Activity />}</div></section>;
}
