import { Component, createRef, type ReactNode } from "react";
import { motion, REDUCED_MOTION_QUERY } from "./motion.ts";
import { examDestination, type Exam } from "./planning.ts";

type Props = { active: boolean; year: number; exams: readonly Exam[]; landingExamId?: string; children: ReactNode };
type Positions = Map<HTMLElement, { x: number; y: number }>;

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
      if (tile.closest("[inert]")) continue;
      const bounds = tile.getBoundingClientRect();
      positions.set(tile, { x: bounds.left - origin.left, y: bounds.top - origin.top });
    }
    return positions;
  }

  getSnapshotBeforeUpdate(previous: Props): Positions | null {
    const { active, year, exams } = this.props;
    if (!active || !previous.active || year !== previous.year || exams === previous.exams ||
      matchMedia(REDUCED_MOTION_QUERY).matches) return null;
    const before = previous.exams.filter((exam) => exam.academicYear === year);
    const after = exams.filter((exam) => exam.academicYear === year);
    const moved = after.length !== before.length || after.some((exam, index) =>
      exam.id !== before[index].id || examDestination(exam) !== examDestination(before[index]));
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
    for (const [tile, end] of last) {
      if (tile.dataset.examId === this.props.landingExamId) continue;
      // Cards that stayed in their list keep their DOM node across the move.
      const start = first.get(tile);
      if (!start) continue;
      const x = start.x - end.x;
      const y = start.y - end.y;
      if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue;
      const movement = tile.animate([
        { transform: `translate(${x}px, ${y}px)` },
        { transform: "none" },
      ], { ...motion.examReflow, fill: "backwards" });
      this.movements.set(tile, movement);
      movement.onfinish = () => this.movements.delete(tile);
    }
  }

  componentWillUnmount() {
    this.stopMovements();
  }

  render() {
    return <section ref={this.board} className="planning-page" aria-labelledby="exam-session-title">{this.props.children}</section>;
  }
}
