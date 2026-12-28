// Procedural cover fixtures: the six test cases from the brief, plus the demo cover.
export type FixtureKind = "demo" | "black" | "black-red-text" | "white" | "pastel" | "grayscale" | "colorful";

export const FIXTURE_KINDS: FixtureKind[] = ["demo", "black", "black-red-text", "white", "pastel", "grayscale", "colorful"];
const SIZE = 640;

export function drawFixture(kind: FixtureKind): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = SIZE;
  c.height = SIZE;
  const g = c.getContext("2d")!;
  const fill = (color: string): void => {
    g.fillStyle = color;
    g.fillRect(0, 0, SIZE, SIZE);
  };
  switch (kind) {
    case "demo": {
      const bg = g.createLinearGradient(0, 0, SIZE, SIZE);
      bg.addColorStop(0, "#14234a");
      bg.addColorStop(1, "#0b1330");
      g.fillStyle = bg;
      g.fillRect(0, 0, SIZE, SIZE);
      g.fillStyle = "#f06a52";
      g.beginPath();
      g.arc(SIZE * 0.62, SIZE * 0.42, SIZE * 0.27, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#f7b267";
      g.beginPath();
      g.arc(SIZE * 0.62, SIZE * 0.42, SIZE * 0.13, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#6fd9c0";
      g.fillRect(SIZE * 0.1, SIZE * 0.78, SIZE * 0.16, SIZE * 0.035);
      break;
    }
    case "black":
      fill("#050505");
      break;
    case "black-red-text":
      fill("#060606");
      g.fillStyle = "#d4202a";
      g.font = "bold 74px sans-serif";
      g.fillText("IOWA", SIZE * 0.34, SIZE * 0.52);
      break;
    case "white":
      fill("#fbfbfb");
      break;
    case "pastel": {
      const bg = g.createLinearGradient(0, 0, SIZE, SIZE);
      bg.addColorStop(0, "#f9d6e3");
      bg.addColorStop(0.5, "#fbeccf");
      bg.addColorStop(1, "#cfe8f3");
      g.fillStyle = bg;
      g.fillRect(0, 0, SIZE, SIZE);
      break;
    }
    case "grayscale": {
      const bg = g.createLinearGradient(0, 0, 0, SIZE);
      bg.addColorStop(0, "#d8d8d8");
      bg.addColorStop(1, "#1c1c1c");
      g.fillStyle = bg;
      g.fillRect(0, 0, SIZE, SIZE);
      g.fillStyle = "#808080";
      g.fillRect(SIZE * 0.25, SIZE * 0.25, SIZE * 0.5, SIZE * 0.5);
      break;
    }
    case "colorful": {
      const hues = ["#e63946", "#f4a261", "#2a9d8f", "#457b9d", "#8e44ad", "#f1c40f"];
      hues.forEach((h, i) => {
        g.fillStyle = h;
        g.fillRect((i % 3) * (SIZE / 3), Math.floor(i / 3) * (SIZE / 2), SIZE / 3, SIZE / 2);
      });
      break;
    }
  }
  return c;
}
