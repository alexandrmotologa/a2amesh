import { Workbench } from "../components/Workbench";
import { getFederationHub } from "../lib/federation";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const hub = getFederationHub();
  const { card, compactJws } = await hub.buildSignedAgentCard(
    process.env.NEXT_PUBLIC_APP_URL ?? "https://a2amesh.vercel.app"
  );

  return <Workbench initialCard={card} initialSignature={compactJws ?? ""} />;
}
