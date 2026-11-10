import type { ComposeKind } from "@/lib/brain/types";

export const COMPOSE: { id: ComposeKind; label: string; instruction: string }[] = [
  {
    id: "blog",
    label: "Blog post",
    instruction: "Write a blog post from the notes. Use a title, a short opening, and concrete sections. Do not add facts that are not in the notes.",
  },
  {
    id: "email",
    label: "Email",
    instruction: "Write an email from the notes. Include a subject line and a short body. Keep the sender's voice plain.",
  },
  {
    id: "meeting",
    label: "Meeting brief",
    instruction: "Write a meeting brief from the notes. Include the point of the meeting, the facts that matter, and open questions.",
  },
  {
    id: "spec",
    label: "Project spec",
    instruction: "Write a project spec from the notes. Include the outcome, constraints, and the next actions that are actually in the notes.",
  },
];
