import { createFileRoute } from "@tanstack/react-router";
import { Nav } from "@/components/site/Nav";
import { LooksStudio } from "@/components/looks/LooksStudio";

export const Route = createFileRoute("/looks")({
  component: LooksPage,
});

function LooksPage() {
  return (
    <>
      <Nav />
      <LooksStudio />
    </>
  );
}
