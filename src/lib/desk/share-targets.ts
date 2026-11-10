import { xPostUrl } from "@/lib/desk/x";

export type SharePayload = {
  title: string;
  text: string;
  url?: string;
  image?: { png: Blob; jpeg: Blob; filename: string } | null;
};

export type ShareTarget = { id: string; label: string; href: string };

export function shareTargets(input: { title: string; text: string; url?: string }): ShareTarget[] {
  const title = input.title.trim() || "NuzeHub";
  const text = input.text.trim();
  const url = input.url?.trim() || "";
  const combined = [text, url].filter(Boolean).join("\n\n");
  const targets: ShareTarget[] = [
    { id: "x", label: "X", href: xPostUrl(text || title, url || undefined) },
    {
      id: "reddit",
      label: "Reddit",
      href: url
        ? `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(title.slice(0, 300))}`
        : `https://www.reddit.com/submit?title=${encodeURIComponent(title.slice(0, 300))}&text=${encodeURIComponent(text.slice(0, 5000))}`,
    },
    { id: "whatsapp", label: "WhatsApp", href: `https://wa.me/?text=${encodeURIComponent(combined.slice(0, 2000))}` },
    {
      id: "email",
      label: "Email",
      href: `mailto:?subject=${encodeURIComponent(title.slice(0, 180))}&body=${encodeURIComponent(combined.slice(0, 6000))}`,
    },
  ];
  if (url) {
    targets.splice(1, 0, {
      id: "facebook",
      label: "Facebook",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
    });
    targets.splice(2, 0, {
      id: "linkedin",
      label: "LinkedIn",
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
    });
  }
  return targets;
}
