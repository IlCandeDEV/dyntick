import { Component, createRef, type ReactNode } from "react";
import { motion, REDUCED_MOTION_QUERY } from "./motion.ts";
import type { ExamZones } from "./planning.ts";

type Props = { active: boolean; year: number; zones: ExamZones; landingExamId?: string; children: ReactNode };
type Positions = Map<string, { tile: HTMLElement; x: number; y: number }>;

export class PlanningBoard extends Component<Props, Record<string, never>, Positions | null> {
  private readonly board = createRef<HTMLElement>();
  private readonly movements = new Map<HTMLElement, Animation>();

  private stopMovements() {
    for (const movement of this.movements.values()) movement.cancel();
    this.movements.clear();
  }

  private positions(): Positions {
    const board = this.board.current;
    const positions: Positions = new Map();
    if (!board) return positions;
    const origin = board.getBoundingClientRect();
    for (const tile of board.querySelectorAll<HTMLElement>(".exam-tiles > li")) {
      const id = tile.dataset.examId;
      if (!id || tile.closest("[inert]")) continue;
      const bounds = tile.getBoundingClientRect();
      positions.set(id, { tile, x: bounds.left - origin.left, y: bounds.top - origin.top });
    }
    return positions;
  }

  getSnapshotBeforeUpdate(previous: Props): Positions | null {
    const { active, year, zones } = this.props;
    if (!active || !previous.active || year !== previous.year || zones === previous.zones ||
      matchMedia(REDUCED_MOTION_QUERY).matches) return null;
    const moved = (Object.keys(zones) as (keyof ExamZones)[]).some((zone) => {
      const before = previous.zones[zone].exams;
      const after = zones[zone].exams;
      return after.length !== before.length || after.some((exam, index) => exam.id !== before[index].id);
    });
    return moved ? this.positions() : null;
  }

  componentDidUpdate(previous: Props, _state: Record<string, never>, first: Positions | null) {
    if (!this.props.active || previous.year !== this.props.year || matchMedia(REDUCED_MOTION_QUERY).matches) {
      this.stopMovements();
      return;
    }
    if (!first) return;
    this.stopMovements();
    const last = this.positions();
    const closingDialog = this.board.current?.querySelector(".exam-edit-dialog[open][data-closing]");
    let delay = 0;
    for (const transition of closingDialog?.getAnimations() ?? []) {
      const endTime = transition.effect?.getComputedTiming().endTime;
      const elapsed = typeof transition.currentTime === "number" ? transition.currentTime : 0;
      if (typeof endTime === "number" && Number.isFinite(endTime)) delay = Math.max(delay, endTime - elapsed);
    }
    for (const [id, end] of last) {
      if (id === this.props.landingExamId) continue;
      const start = first.get(id);
      if (!start) continue;
      const x = start.x - end.x;
      const y = start.y - end.y;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
      const movement = end.tile.animate([
        { transform: `translate(${x}px, ${y}px)` },
        { transform: "none" },
      ], { ...motion.examReflow, delay, fill: "backwards" });
      this.movements.set(end.tile, movement);
      movement.onfinish = () => this.movements.delete(end.tile);
    }
  }

  componentWillUnmount() {
    this.stopMovements();
  }

  render() {
    return <section ref={this.board} className="planning-page" aria-labelledby="exam-session-title">{this.props.children}</section>;
  }
}
