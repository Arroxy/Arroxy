// A site's mark, as the door of a site that let nobody in shows it: YouTube's
// own, else the first letter of the site's name, else a globe.  Arroxy asks
// the site for no icon: it has just turned this connection away.
import { Globe } from "lucide-react";
import { YouTubeMark } from "@/components/brand-icons";
import { firstLetter } from "@/view/siteWait";

/** 82 by 82 around 0 0. */
export function SiteMark({ site, name, lang }: { site: string; name: string; lang: string }) {
  const at = { x: -41, y: -41, width: 82, height: 82 };
  if (site === "youtube") return <YouTubeMark {...at} color="#ff0033" />;
  const letter = firstLetter(lang, name);
  if (letter === undefined) return <Globe {...at} color="#5b6785" strokeWidth={1.75} />;
  return (
    <text
      textAnchor="middle"
      dominantBaseline="central"
      fontSize={76}
      fontWeight={700}
      fill="#33405f"
    >
      {letter}
    </text>
  );
}
