// Settings' Telegram page: connecting the person's own bot (Connect.tsx), and
// once it answers them, how it stands and how it works for them, the same
// settings as the bot's own /settings.
import type { ReactNode } from "react";
import { ExternalLink, MessageCircle, SlidersHorizontal } from "lucide-react";
import { botLink } from "@arroxy/client/telegram";
import { TelegramMark } from "@/components/brand-icons";
import { Group, Row } from "@/components/page";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useText } from "@/i18n";
import { cn } from "@/lib/utils";
import { ComingHere } from "@/screens/coming/ComingHere";
import { type TelegramBot, useBotDevice, useStore, useTelegramBot } from "@/store";
import { useEdit } from "@/view/edit";
import { useLinks, useShowLinks } from "@/view/links";
import { profileName, profileNameOf, shownProfilesOf } from "@/view/profile";
import { groupName, profilesByGroup } from "@/view/profileGroups";
import { Connect, Out } from "./Connect";
import { botElsewhere, BotThere, QuestionRows, useBotEdit, useBotWords } from "./Questions";
import { Trouble } from "./Trouble";

// No profile's key; an empty one would read as nothing picked.
const BY_LINK = "by link";

/** Which profile the links sent to the bot get: each its own by Profiles for links, or one for all. */
function ProfileRow() {
  const s = useStore();
  const x = useText();
  const say = useBotWords();
  const edit = useEdit();
  const links = useLinks();
  const showLinks = useShowLinks();
  const device = useBotDevice();
  if (device === undefined) return null;
  const mine = device.spec.activeProfile ?? "";
  const byLink = device.spec.oneProfile !== true;
  const save = (patch: object) => void edit([{ ref: device.ref, patch } as never]);
  const title = say("profile");
  return (
    <Row
      label={title}
      icon={<SlidersHorizontal aria-hidden />}
      hint={
        byLink ? (
          <>
            <Button
              variant="link"
              size="block"
              className="inline min-h-0 border-0 p-0 text-xs"
              onClick={() => showLinks()}
            >
              {x.t("settings.section.links")}
            </Button>
            {" · "}
            {/* The one line of that page the bot has for itself. */}
            {x.t("settings.telegram.profile.line", {
              what: x.t("links.line.yours"),
              profile: links.nameOf(mine),
            })}
          </>
        ) : (
          x.t("settings.telegram.profile.one")
        )
      }
    >
      <Select
        value={byLink ? BY_LINK : mine}
        onValueChange={(v) =>
          save(v === BY_LINK ? { oneProfile: null } : { activeProfile: v, oneProfile: true })
        }
      >
        <SelectTrigger size="sm" className="min-w-52" aria-label={title}>
          <SelectValue>
            {byLink ? say("by_link") : profileNameOf(x.t, s.profiles, mine)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={BY_LINK}>{say("by_link")}</SelectItem>
          {profilesByGroup(s.profileGroups, shownProfilesOf(s.profiles), { hideEmpty: true }).map(
            ({ key, group, profiles }) => (
              <SelectGroup key={key}>
                <SelectLabel>{group === undefined ? key : groupName(x.t, group)}</SelectLabel>
                {profiles.map((p) => (
                  <SelectItem key={p.ref.key} value={p.ref.key}>
                    {profileName(x.t, p)}
                  </SelectItem>
                ))}
              </SelectGroup>
            ),
          )}
        </SelectContent>
      </Select>
    </Row>
  );
}

const Stands = ({ works, children }: { works: boolean; children: ReactNode }) => (
  <span role="status" className="flex gap-1.5">
    {/* On the middle of the first line. */}
    <span aria-hidden className="flex h-[1lh] shrink-0 items-center">
      <i className={cn("size-1.5 rounded-full", works ? "bg-success" : "bg-warning")} />
    </span>
    <span className="min-w-0">{children}</span>
  </span>
);

function Connected({ bot }: { bot: TelegramBot }) {
  const x = useText();
  const save = useBotEdit(bot);
  const { username = "", person } = bot;
  return (
    <>
      <Group title={x.t("settings.telegram.yours")}>
        <Row
          label={<bdi dir="ltr">@{username}</bdi>}
          icon={<TelegramMark aria-hidden />}
          also={x.t("settings.also.telegram")}
          hint={
            <Stands works={bot.trouble === undefined}>
              {bot.trouble === undefined
                ? x.t("settings.telegram.works", {
                    name: person?.name ?? "",
                    username: person?.username === undefined ? "none" : `@${person.username}`,
                  })
                : x.t("settings.telegram.stuck")}
            </Stands>
          }
        >
          <span className="flex flex-wrap gap-2">
            <Out to={botLink(username)}>
              {x.t("settings.telegram.open")}
              <ExternalLink aria-hidden />
            </Out>
            {botElsewhere(bot) ? (
              <BotThere bot={bot} />
            ) : (
              <Popover>
                <PopoverTrigger render={<Button size="sm" variant="outline" />}>
                  {x.t("settings.telegram.disconnect.open")}
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 max-w-[calc(100vw-2rem)]">
                  <PopoverHeader>
                    <PopoverTitle>{x.t("settings.telegram.disconnect.title")}</PopoverTitle>
                    <PopoverDescription>
                      {x.t("settings.telegram.disconnect.body")}
                    </PopoverDescription>
                  </PopoverHeader>
                  <div className="flex justify-end">
                    <Button size="sm" onClick={() => void save({ disconnect: true })}>
                      {x.t("settings.telegram.disconnect.yes")}
                    </Button>
                  </div>
                </PopoverContent>
              </Popover>
            )}
          </span>
        </Row>
        <Trouble bot={bot} />
      </Group>
      <Group title={x.t("settings.telegram.how")} hint={x.t("settings.telegram.howHint")}>
        <ProfileRow />
        <QuestionRows bot={bot} />
      </Group>
    </>
  );
}

export function TelegramPage() {
  const x = useText();
  const bot = useTelegramBot();
  if (bot === undefined || bot === null) return null;
  return (
    <>
      {bot.state === "connected" ? <Connected bot={bot} /> : <Connect bot={bot} />}
      <Group title={x.t("settings.telegram.chats")}>
        <Row
          label={x.t("coming.telegramChats.heading")}
          hint={x.t("settings.telegram.chatsHint")}
          icon={<MessageCircle aria-hidden />}
        >
          <ComingHere id="telegramChats">
            <Button size="sm" variant="outline">
              {x.t("settings.telegram.signIn")}
            </Button>
          </ComingHere>
        </Row>
      </Group>
    </>
  );
}
