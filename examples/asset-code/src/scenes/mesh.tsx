import {
  Circle,
  Code,
  CODE,
  Layout,
  Line,
  lines,
  makeScene2D,
  Node,
  Path,
  Rect,
  Txt,
} from '@motion-canvas/2d';
import {
  all,
  createRef,
  createRefArray,
  easeInCubic,
  easeInOutCubic,
  easeOutCubic,
  Ref,
  RefArray,
  sequence,
  ThreadGenerator,
  Vector2,
  waitTransition,
  waitUntil,
} from '@motion-canvas/core';
import type {Vector3} from 'three';
import {Paper, RSCode, Tetrahedron} from '../nodes';
import {Theme} from '../styles';
import assetTiles from '../svg/asset-tiles.svg?raw';
import executable from '../svg/executable.svg?raw';

// ============================================================================
// CONSTANTS & CONFIGURATION
// ============================================================================

const ANIMATION_CONFIG = {
  // Durations
  TILE_SCALE_DURATION: 0.4,
  TILE_SCALE_STAGGER: 0.02,
  CODE_SLIDE_DURATION: 0.6,
  VERTEX_HIGHLIGHT_DURATION: 0.3,
  COMPILE_DURATION: 0.6,

  // Tetrahedron
  TETRA_INITIAL_Y: 16,
  TETRA_LINE_WIDTH: 8,
  TETRA_INITIAL_RADIUS: 2,
  TETRA_ZOOMED_RADIUS: 10,
  TETRA_INITIAL_ORBIT: -90,
  TETRA_ZOOMED_ORBIT: -196,
  TETRA_ZOOMED_POSITION: [380, 60] as [number, number],

  // Vertex markers
  VERTEX_SIZE_SMALL: 8,
  VERTEX_SIZE_LARGE: 32,
  VERTEX_INDICES: [0, 1, 3],

  // Executable compilation
  EXEC_FINAL_POSITION: [80, 370] as [number, number],
  EXEC_FINAL_SIZE: 160,

  // SVG parsing
  SVG_FLIP_THRESHOLD: 1100,
  SVG_MIN_SIZE_FOR_PAPER: 100,
  SVG_RECT_RADIUS: 8,
  MAIN_RECT_INDEX: 5,
};

const EASING = {
  scaleIn: easeOutCubic,
  scaleOut: easeInCubic,
  movement: easeInOutCubic,
};

const theme = {
  ...Theme,
  main: '#2ac2a5',
  bg: '#1a2422',
  bgDark: '#0a0f0e',
  stroke: '#5c6664',
};

// ============================================================================
// SVG PARSING SETUP
// ============================================================================

const container = document.createElement('div');
container.innerHTML = assetTiles;
const assetSVG = container.querySelector('svg')!;
container.innerHTML = executable;
const executableSVG = container.querySelector('svg')!;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Parse SVG elements and create Motion Canvas components.
 * Handles rects, paths, and optional text elements.
 */
function parseSvgToRects(
  svg: SVGSVGElement,
  refs: RefArray<Rect>,
  options: {
    wrapper: Node;
    usePaper?: boolean;
    includeText?: boolean;
    initialScale?: number;
    fillColor?: string;
    strokeColor?: string;
  },
) {
  let currentParent: Rect | null = null;
  let textRef: Ref<Txt> | null = null;

  for (const element of svg.children) {
    if (element instanceof SVGRectElement) {
      const width = parseFloat(element.getAttribute('width')!);
      const height = parseFloat(element.getAttribute('height')!);
      const x = parseFloat(element.getAttribute('x')!) + width / 2;
      const y = parseFloat(element.getAttribute('y')!) + height / 2;

      const shouldFlip = x > ANIMATION_CONFIG.SVG_FLIP_THRESHOLD;
      const usePaperComponent =
        options.usePaper &&
        width > ANIMATION_CONFIG.SVG_MIN_SIZE_FOR_PAPER &&
        height > ANIMATION_CONFIG.SVG_MIN_SIZE_FOR_PAPER;

      const Component = usePaperComponent ? Paper : Rect;

      options.wrapper.add(
        <Component
          flip={shouldFlip}
          ref={refs}
          x={x}
          y={y}
          width={width}
          height={height}
          fill={options.fillColor ?? theme.bg}
          radius={ANIMATION_CONFIG.SVG_RECT_RADIUS}
          scale={options.initialScale ?? 0}
        />,
      );

      currentParent = refs.at(-1)!;
    } else if (element instanceof SVGPathElement) {
      if (currentParent) {
        currentParent.add(
          <Path
            position={currentParent.position().scale(-1)}
            data={element.getAttribute('d')!}
            fill={options.strokeColor ?? theme.stroke}
          />,
        );
      }
    } else if (options.includeText && element instanceof SVGTextElement) {
      if (currentParent) {
        const x = parseFloat(element.getAttribute('x')!) - currentParent.x();
        const y =
          parseFloat(element.getAttribute('y')!) - currentParent.y() - 10;

        const txtNode = createRef<Txt>();
        currentParent.add(
          <Txt
            ref={txtNode}
            offsetX={-1}
            height={40}
            lineHeight={48}
            fontFamily={'JetBrains Mono'}
            fontWeight={700}
            fontSize={28}
            fill={'rgba(255, 255, 255, 0.6)'}
            x={x}
            y={y}
          />,
        );
        textRef = txtNode;
      }
    }
  }

  return {textRef};
}

/**
 * Format tetrahedron vertices as Rust array literal.
 * Example output: [[  1.00,   0.00,   2.00]]
 */
function formatVertexData(tetrahedron: Tetrahedron): string {
  const formatCoordinate = (value: number) => value.toFixed(2).padStart(5, ' ');

  const formatVertex = (vertex: Vector3) =>
    `[${[vertex.x, vertex.y, vertex.z].map(formatCoordinate).join(`, `)}]`;

  const formattedLines = Tetrahedron.indices
    .flatMap(face =>
      face.map(i => {
        const vertex = tetrahedron.vertices()[i];
        return formatVertex(vertex);
      }),
    )
    .map(line => '  ' + line)
    .join(',\n');

  return formattedLines + ',';
}

/**
 * Vertex marker component that highlights during triangle drawing animation.
 */
function VertexMarker({
  tetrahedron,
  vertexIndex,
  drawProgress,
  progressThreshold,
  activeColor,
  inactiveColor,
  size = ANIMATION_CONFIG.VERTEX_SIZE_SMALL,
  bgColor,
}: {
  tetrahedron: Tetrahedron;
  vertexIndex: number;
  drawProgress: () => number;
  progressThreshold: number;
  activeColor: string;
  inactiveColor: string;
  size?: number;
  bgColor: string;
}) {
  return (
    <Circle
      position={() => tetrahedron.projectedVertices()[vertexIndex]}
      size={size}
      lineWidth={8}
      fill={bgColor}
      stroke={() =>
        drawProgress() > progressThreshold ? activeColor : inactiveColor
      }
    />
  );
}

/**
 * Animate highlighting of individual vertices with code synchronization.
 */
function* highlightVertex(
  codeRef: Code,
  vertexCircles: Circle[],
  currentIndex: number,
  codeLineNumber: number,
  duration = ANIMATION_CONFIG.VERTEX_HIGHLIGHT_DURATION,
) {
  const animations: ThreadGenerator[] = [
    codeRef.selection(lines(codeLineNumber), duration),
    vertexCircles[currentIndex].size(
      ANIMATION_CONFIG.VERTEX_SIZE_LARGE,
      duration,
    ),
  ];

  // Shrink previous vertex
  if (currentIndex > 0) {
    animations.push(
      vertexCircles[currentIndex - 1].size(
        ANIMATION_CONFIG.VERTEX_SIZE_SMALL,
        duration,
      ),
    );
  }

  yield* all(...animations);
}

/**
 * Animate compilation: code + data → executable.
 * Two-phase animation: compress and reveal.
 */
function* animateCompilation(
  execBox: Rect,
  codeBox: Rect,
  dataBox: Rect,
  tetrahedron: Tetrahedron,
  codeComponent: Code,
  codeIcon: Rect,
  label: Txt,
  targets: {execSize: Vector2; data: Vector2; code: Vector2},
) {
  const DURATION = ANIMATION_CONFIG.COMPILE_DURATION;

  // Phase 1: Compress code and data into executable
  yield* all(
    // Executable box
    execBox.size(targets.execSize, DURATION, EASING.scaleOut),
    execBox.fill(theme.bg, DURATION / 2, EASING.scaleOut),

    // Reset tetrahedron
    tetrahedron.radius(
      ANIMATION_CONFIG.TETRA_INITIAL_RADIUS,
      DURATION,
      EASING.scaleOut,
    ),
    tetrahedron.orbit(
      ANIMATION_CONFIG.TETRA_INITIAL_ORBIT,
      DURATION,
      EASING.scaleOut,
    ),

    // Code transformation
    codeBox.position(
      targets.data,
      DURATION,
      EASING.scaleOut,
      Vector2.createArcLerp(true),
    ),
    codeComponent.scale(
      0.2,
      DURATION,
      EASING.scaleOut,
      Vector2.createArcLerp(true, 2),
    ),
    codeComponent.opacity(0, DURATION, EASING.scaleOut),
    codeIcon.opacity(1, DURATION, EASING.scaleOut),

    // Data transformation
    dataBox.position(
      targets.code,
      DURATION,
      EASING.scaleOut,
      Vector2.createArcLerp(true, 2),
    ),
  );

  codeBox.clip(true);
  dataBox.clip(true);

  // Phase 2: Reveal executable contents
  yield* all(
    codeBox.childAs<Circle>(0).scale(1, 0.3, EASING.scaleIn),
    dataBox.childAs<Circle>(0).scale(1, 0.3, EASING.scaleIn),
    label.text('EXECUTABLE FILE', 0.3, EASING.scaleIn),
  );
}

// ============================================================================
// SCENE
// ============================================================================

export default makeScene2D(function* (view) {
  const rects = createRefArray<Rect>();
  const wrapper = <Node position={view.size().div(-2)} />;
  view.fill(theme.bgDark);
  view.add(wrapper);

  // Parse asset tiles SVG into rects
  parseSvgToRects(assetSVG, rects, {
    wrapper,
    usePaper: true,
    initialScale: 0,
    fillColor: theme.bg,
    strokeColor: theme.stroke,
  });

  const tetra = createRef<Tetrahedron>();
  const mainRect = rects[ANIMATION_CONFIG.MAIN_RECT_INDEX];
  mainRect.add(
    <Tetrahedron
      y={ANIMATION_CONFIG.TETRA_INITIAL_Y}
      ref={tetra}
      lineWidth={ANIMATION_CONFIG.TETRA_LINE_WIDTH}
      stroke={theme.stroke}
      radius={ANIMATION_CONFIG.TETRA_INITIAL_RADIUS}
      orbit={ANIMATION_CONFIG.TETRA_INITIAL_ORBIT}
    />,
  );

  rects.reverse();
  yield* waitTransition(2.1);
  yield* sequence(
    ANIMATION_CONFIG.TILE_SCALE_STAGGER,
    ...rects.map(rect =>
      rect.scale(1, ANIMATION_CONFIG.TILE_SCALE_DURATION, EASING.scaleIn),
    ),
  );

  yield* waitUntil('zoom_mesh');

  const code = createRef<Code>();
  const data = Code.createSignal(formatVertexData(tetra()));

  view.add(
    <RSCode
      x={-view.width()}
      offsetX={-1}
      ref={code}
      code={CODE`[\n${data}\n];`}
    />,
  );

  rects.reverse();
  tetra().reparent(view);
  yield* all(
    tetra().orbit(ANIMATION_CONFIG.TETRA_ZOOMED_ORBIT, 1.2),
    tetra().radius(ANIMATION_CONFIG.TETRA_ZOOMED_RADIUS, 1.2),
    tetra().position(ANIMATION_CONFIG.TETRA_ZOOMED_POSITION, 1.2),
    sequence(
      ANIMATION_CONFIG.TILE_SCALE_STAGGER,
      ...rects.map(rect =>
        rect.scale(0, ANIMATION_CONFIG.TILE_SCALE_DURATION, EASING.scaleOut),
      ),
    ),
  );

  yield* waitUntil('show_code');
  yield* code().x(
    view.width() / -2 + 160,
    ANIMATION_CONFIG.CODE_SLIDE_DURATION,
    EASING.scaleIn,
  );

  yield* waitUntil('highlight_face');
  const triangle = createRef<Line>();
  const vertices = createRefArray<Circle>();
  tetra().add(
    <Line
      ref={triangle}
      lineWidth={ANIMATION_CONFIG.TETRA_LINE_WIDTH}
      lineCap={'round'}
      lineJoin={'round'}
      stroke={theme.main}
      end={0}
      points={() => [
        tetra().projectedVertices()[0],
        tetra().projectedVertices()[1],
        tetra().projectedVertices()[3],
        tetra().projectedVertices()[0],
      ]}
    />,
  );
  tetra().add(
    ANIMATION_CONFIG.VERTEX_INDICES.map((i, index) => (
      <Circle
        ref={vertices}
        position={() => tetra().projectedVertices()[i]}
        size={ANIMATION_CONFIG.VERTEX_SIZE_SMALL}
        lineWidth={ANIMATION_CONFIG.TETRA_LINE_WIDTH}
        fill={theme.bgDark}
        stroke={() => (triangle().end() > index / 3 ? theme.main : '#666')}
      />
    )),
  );

  yield* all(triangle().end(1, 0.6), code().selection(lines(4, 6), 0.6));

  yield* waitUntil('vertex_1');
  yield* highlightVertex(code(), vertices, 0, 4);

  yield* waitUntil('vertex_2');
  yield* highlightVertex(code(), vertices, 1, 5);

  yield* waitUntil('vertex_3');
  yield* highlightVertex(code(), vertices, 2, 6);

  yield* waitUntil('structure');
  yield* all(
    code().code.prepend(0.4)`const MESH: [[f32; 3]; 12] = `,
    code().selection(lines(0), 0.4),
    vertices[2].size(
      ANIMATION_CONFIG.VERTEX_SIZE_SMALL,
      ANIMATION_CONFIG.VERTEX_HIGHLIGHT_DURATION,
    ),
    triangle().end(0, ANIMATION_CONFIG.VERTEX_HIGHLIGHT_DURATION),
  );
  vertices.forEach(v => v.remove());
  triangle().remove();

  yield* waitUntil('reference');
  yield code().selection(lines(4, 17), 0.6);
  yield code().code.append(
    `

fn render_mesh(matrix: &Mat4) {
  for chunk in MESH.chunks(3) {
    let v0 = chunk[0];
    let v1 = chunk[1];
    let v2 = chunk[2];
    // Just an example. You probably 
    // wouldn't render a mesh like this.
    draw_face(
      matrix.transform(v0), 
      matrix.transform(v1),
      matrix.transform(v2),
    );
  }
}`,
    0.6,
  );
  yield* data(`  // vertices`, 0.6);

  yield* waitUntil('highlight');
  yield* code().selection(code().findAllRanges('MESH'), 0.4);

  const exec = createRefArray<Rect>();

  // Parse executable SVG into rects
  const {textRef: labelRef} = parseSvgToRects(executableSVG, exec, {
    wrapper,
    usePaper: false,
    includeText: true,
    initialScale: 1,
    fillColor: theme.bg,
    strokeColor: '#666',
  });
  const label = labelRef!;

  // Add inner circles for later animation
  exec.forEach((rect, index) => {
    if (index < 3) {
      // Only first 3 rects need circles
      rect.add(
        <Circle
          scale={0}
          size={Vector2.magnitude(rect.width(), rect.height())}
          fill={theme.bgDark}
        />,
      );
    }
  });

  const execBox = exec[0];
  const codeBox = exec[1];
  const dataBox = exec[2];
  const codeIcon = exec[3];

  const execSize = execBox.size();
  execBox.size('100%');
  codeIcon.reparent(dataBox);
  codeIcon.opacity(0);
  const targetData = codeBox.position();
  const targetCode = dataBox.position();
  tetra().reparent(wrapper);
  code().reparent(wrapper);
  code().moveOffset(Vector2.zero);

  codeBox.position(tetra().position());
  dataBox.position(code().position());
  tetra().reparent(codeBox);
  code().reparent(dataBox);

  yield* waitUntil('compile');

  // Animate compilation: code + data → executable
  yield* animateCompilation(
    execBox,
    codeBox,
    dataBox,
    tetra(),
    code(),
    codeIcon,
    label(),
    {
      execSize: execSize,
      data: targetData,
      code: targetCode,
    },
  );

  execBox.childAs(0).remove();
  execBox.layout(true).direction('column').padding(40).gap(40);
  execBox.add(codeBox);
  codeBox.childrenAs<Layout>().forEach(c => c.layout(false));
  codeBox.width(null);
  execBox.add(dataBox);
  dataBox.childrenAs<Layout>().forEach(c => c.layout(false));
  dataBox.width(null);

  yield* waitUntil('next');
  execBox.moveOffset(Vector2.topLeft);
  tetra().size(300);
  yield* all(
    // bg: '#241a1a',
    // bgDark: '#0f0a0a',
    view.fill('#0f0a0a', 0.6),
    execBox.fill('#241a1a', 0.6),
    codeBox.childAs<Circle>(0).fill('#0f0a0a', 0.6),
    dataBox.childAs<Circle>(0).fill('#0f0a0a', 0.6),
    execBox.position(
      ANIMATION_CONFIG.EXEC_FINAL_POSITION,
      0.6,
      EASING.movement,
      Vector2.createArcLerp(true, 2),
    ),
    execBox.size(
      ANIMATION_CONFIG.EXEC_FINAL_SIZE,
      0.6,
      EASING.movement,
      Vector2.createArcLerp(true, 2),
    ),
    execBox.padding(20, 0.6),
    execBox.gap(0, 0.6),
    label().opacity(0, 0.3),
    label().height(0, 0.3),
    codeBox.margin.bottom(-20, 0.3),
    tetra().opacity(0, 0.3),
    codeIcon.opacity(0, 0.3),
  );
});
