import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "@/lib/i18n";
import type { CropRef } from "@ponica/shared";
import { OverlapTimeline, SlotGrid, StageStepper } from "@/components/product";
import { PageHead } from "@/components/ui/PageHead";
import { Sheet } from "@/components/ui/Sheet";

const kangkung: CropRef = {
  id: "kangkung",
  nameEn: "Water Spinach",
  nameMs: "Kangkung",
  tone: "leaf",
  isPreset: true,
};

const sawi: CropRef = {
  id: "sawi",
  nameEn: "Mustard Greens",
  nameMs: "Sawi",
  tone: "leaf",
  isPreset: true,
};

beforeAll(async () => {
  await i18n.changeLanguage("en");
});

afterAll(async () => {
  await i18n.changeLanguage("ms");
});

afterEach(() => {
  cleanup();
});

const DAY = 86_400_000;
const NOW = Date.UTC(2027, 0, 10, 4); // 10 Jan 2027, noon MYT

describe("OverlapTimeline", () => {
  it("renders both lanes and a text summary with real dates", () => {
    render(
      <OverlapTimeline
        current={{ crop: kangkung, startAt: NOW - 10 * DAY, harvestAt: NOW + 15 * DAY }}
        next={{ crop: sawi, germinateAt: NOW + 3 * DAY, harvestAt: NOW + 40 * DAY }}
        now={NOW}
      />,
    );
    expect(screen.getByTestId("overlap-timeline")).toBeInTheDocument();
    expect(screen.getByText("System")).toBeInTheDocument();
    expect(screen.getByText("Nursery")).toBeInTheDocument();
    // The accessible summary carries the same information as the chart.
    expect(screen.getByText(/Water Spinach sown/)).toBeInTheDocument();
    expect(screen.getByText(/The next batch, Mustard Greens/)).toBeInTheDocument();
  });

  it("keeps the chart aria-hidden and offers the full view in preview mode", () => {
    const onViewFull = vi.fn();
    const { container } = render(
      <OverlapTimeline
        current={{ crop: kangkung, startAt: NOW - 5 * DAY, harvestAt: NOW + 10 * DAY }}
        now={NOW}
        variant="preview"
        onViewFull={onViewFull}
      />,
    );
    const chart = container.querySelector(".tl-chart");
    expect(chart).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(screen.getByRole("button", { name: /View full/ }));
    expect(onViewFull).toHaveBeenCalledTimes(1);
  });

  it("renders without a next batch", () => {
    render(
      <OverlapTimeline current={{ crop: kangkung, startAt: NOW, harvestAt: NOW + 25 * DAY }} now={NOW} />,
    );
    expect(screen.getByTestId("overlap-timeline")).toBeInTheDocument();
    expect(screen.getByText(/expected to harvest/)).toBeInTheDocument();
  });
});

describe("StageStepper", () => {
  it("prints five stages and marks the current one", () => {
    render(<StageStepper stage="seedling" stageChangedAt={NOW} />);
    const stepper = screen.getByTestId("stage-stepper");
    expect(stepper.querySelectorAll(".stage-step")).toHaveLength(5);
    expect(stepper.querySelectorAll(".stage-step.is-complete")).toHaveLength(1);
    const current = stepper.querySelector(".stage-step.is-current");
    expect(current).not.toBeNull();
    expect(current).toHaveAttribute("aria-current", "step");
    expect(screen.getByText("Seedling")).toBeInTheDocument();
  });
});

describe("SlotGrid", () => {
  it("renders occupied holes in leaf tint and dashed empty holes", () => {
    const { container } = render(
      <SlotGrid
        totalSlots={6}
        batches={[
          { id: "b1", crop: kangkung, slotsUsed: 2 },
          { id: "b2", crop: sawi, slotsUsed: 1 },
        ]}
      />,
    );
    expect(screen.getByTestId("slot-grid")).toBeInTheDocument();
    expect(container.querySelectorAll(".slot--occupied")).toHaveLength(3);
    expect(container.querySelectorAll(".slot--empty")).toHaveLength(3);
  });

  it("exposes empty holes as labelled buttons when interactive", () => {
    const onEmptySlot = vi.fn();
    const { container } = render(
      <SlotGrid
        totalSlots={3}
        batches={[{ id: "b1", crop: kangkung, slotsUsed: 1 }]}
        interactive
        onEmptySlot={onEmptySlot}
      />,
    );
    const buttons = container.querySelectorAll("button.slot--empty");
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(onEmptySlot).toHaveBeenCalledTimes(1);
  });
});

describe("PageHead", () => {
  it("renders exactly one h1", () => {
    render(<PageHead title="Hari Ini" sub="6 Dis 2026" />);
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});

describe("Sheet", () => {
  it("closes on Escape and on the close button", () => {
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} title="Rekod baharu">
        <p>Body</p>
      </Sheet>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("aria-modal", "true");
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("renders nothing while closed", () => {
    render(
      <Sheet open={false} onClose={() => {}} title="Tutup">
        <p>Body</p>
      </Sheet>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
