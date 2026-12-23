import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { render } from '../../../test/test-utils';
import PixelMascot from '../../PixelMascot';
import Pixel from '../../../pages/Pixel';
import { deriveProcessStage } from '../processStage';
import MorphingComposer from '../MorphingComposer';

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('PixelMascot Orvyn Orb', () => {
  it('renders matte core and pill eyes without plasma rings or bloom across sizes and states', () => {
    const states = ['idle', 'thinking', 'working', 'streaming', 'done', 'error', 'sleeping'];
    const { container, rerender } = rtlRender(<PixelMascot size="welcome" state="idle" />);

    expect(container.querySelector('.orvyn-orb[data-size="welcome"]')).toBeTruthy();
    expect(container.querySelector('.orvyn-orb-core')).toBeTruthy();
    expect(container.querySelectorAll('.orvyn-orb-eye')).toHaveLength(2);
    expect(container.querySelector('.orvyn-orb-ring-a')).toBeNull();
    expect(container.querySelector('.orvyn-orb-ring-b')).toBeNull();
    expect(container.querySelector('.orvyn-orb-bloom')).toBeNull();

    for (const state of states) {
      rerender(<PixelMascot size="pill" state={state} />);
      const orb = container.querySelector('.orvyn-orb[data-size="pill"]');
      expect(orb).toBeTruthy();
      expect(orb.getAttribute('data-state')).toBe(state);
    }
  });

  it('preserves interactive play bounce on click', () => {
    rtlRender(<PixelMascot size="welcome" interactive name="Orvyn" />);
    const btn = screen.getByRole('button', { name: 'Play with Orvyn' });
    fireEvent.click(btn);
    expect(btn.querySelector('.orvyn-orb.is-playing')).toBeTruthy();
  });
});

describe('deriveProcessStage & MorphingComposer', () => {
  it('maps ods.task.activity events to concise pill stage labels', () => {
    const stage = deriveProcessStage(
      {
        state: 'running',
        events: [
          { kind: 'read', state: 'completed', display: { label: 'Read App.jsx' } },
          { kind: 'edit', state: 'running', display: { label: 'Editing theme.css' } },
        ],
        goal: { steps: [{ status: 'done' }, { status: 'in_progress' }, { status: 'pending' }] },
      },
      { sending: true, stopping: false }
    );
    expect(stage.label).toBe('Editing theme.css');
    expect(stage.orbState).toBe('working');
    expect(stage.stepIndex).toBe(1);
    expect(stage.stepTotal).toBe(3);
    expect(stage.events).toHaveLength(2);
  });

  it('provides fallback labels for event kinds, stopping, and failed states', () => {
    expect(deriveProcessStage(null, { sending: true, stopping: false })).toEqual({
      label: 'Thinking…',
      orbState: 'thinking',
      stepIndex: 0,
      stepTotal: 0,
      events: [],
    });

    expect(deriveProcessStage(null, { sending: true, stopping: true }).label).toBe('Stopping…');

    const cases = [
      ['read', 'Reading files…'],
      ['agent', 'Thinking…'],
      ['run', 'Running command…'],
      ['edit', 'Editing files…'],
      ['browser', 'Checking browser…'],
      ['preview', 'Rendering preview…'],
      ['action', 'Working…'],
    ];
    for (const [kind, expectedLabel] of cases) {
      const result = deriveProcessStage(
        { state: 'running', events: [{ kind, state: 'running', display: null }] },
        { sending: true, stopping: false }
      );
      expect(result.label).toBe(expectedLabel);
    }

    const failed = deriveProcessStage({ state: 'failed', events: [] }, { sending: false, stopping: false });
    expect(failed.orbState).toBe('error');
  });

  it('renders expanded composer card when idle and collapses into process pill when running', async () => {
    const onStop = vi.fn();
    const { rerender } = rtlRender(
      <MorphingComposer
        isRunning={false}
        stage={{ label: 'Ready', orbState: 'idle', stepIndex: 0, stepTotal: 0, events: [] }}
        onStop={onStop}
      >
        <textarea aria-label="Prompt" />
      </MorphingComposer>
    );

    expect(screen.queryByTestId('process-pill')).toBeNull();
    expect(screen.getByLabelText('Prompt')).toBeTruthy();
    expect(document.querySelector('.orvyn-composer-card')).toBeTruthy();
    expect(document.querySelector('.orvyn-composer-card > .rim')).toBeTruthy();

    await act(async () => {
      rerender(
        <MorphingComposer
          isRunning={true}
          stage={{
            label: 'Searching workspace',
            orbState: 'working',
            stepIndex: 1,
            stepTotal: 3,
            events: [
              { sequence: 1, kind: 'read', state: 'completed', display: { label: 'Read App.jsx' } },
              { sequence: 2, kind: 'run', state: 'running', display: { label: 'Searching workspace' } },
            ],
          }}
          onStop={onStop}
        >
          <textarea aria-label="Prompt" />
        </MorphingComposer>
      );
    });

    const pill = screen.getByTestId('process-pill');
    expect(pill).toBeTruthy();
    expect(pill.querySelector('.orvyn-orb[data-size="pill"]')).toBeTruthy();
    expect(pill.querySelector('.rim[data-shape="pill"][data-lit]')).toBeTruthy();
    expect(within(pill).getByText('Searching workspace')).toBeTruthy();
    expect(screen.getByTestId('process-step-dots').children).toHaveLength(3);

    // Trace drawer toggles via chevron
    const traceBtn = screen.getByRole('button', { name: /trace/i });
    expect(screen.queryByRole('region', { name: /process trace/i })).toBeNull();
    fireEvent.click(traceBtn);
    expect(screen.getByRole('region', { name: /process trace/i })).toBeTruthy();
    expect(screen.getByText('Read App.jsx')).toBeTruthy();

    // Stop button triggers onStop
    fireEvent.click(screen.getByRole('button', { name: /stop/i }));
    expect(onStop).toHaveBeenCalledTimes(1);

    // First Escape closes trace drawer without calling onStop
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('region', { name: /process trace/i })).toBeNull();
    expect(onStop).toHaveBeenCalledTimes(1);

    // Second Escape when trace is closed triggers onStop
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onStop).toHaveBeenCalledTimes(2);
  });

  it('wires MorphingComposer in Pixel.jsx with live ods.task.activity updates and Stop cancellation', async () => {
    let stream;
    const body = new globalThis.ReadableStream({ start(controller) { stream = controller; } });
    const fetchMock = vi.fn(async (url) => {
      if (String(url).endsWith('/chat/stream')) {
        return { ok: true, headers: new Map([['content-type', 'text/event-stream']]), body };
      }
      if (String(url).endsWith('/chat/cancel')) {
        return { ok: true, json: async () => ({ aborted: true }) };
      }
      return { ok: true, json: async () => ({ available: true }) };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<Pixel />);
    const input = await screen.findByPlaceholderText('Message Orvyn...');
    expect(document.querySelector('.orvyn-composer-card')).toBeTruthy();
    expect(document.querySelector('.orvyn-composer-glow')).toBeNull();

    fireEvent.change(input, { target: { value: 'Update the orb' } });
    fireEvent.click(screen.getByTitle('Send'));

    const pill = await screen.findByTestId('process-pill');
    expect(pill).toBeTruthy();
    expect(within(pill).getByText('Thinking…')).toBeTruthy();

    const runId = 'chatcmpl_11111111-2222-4333-8444-555555555555';
    const task = {
      schemaVersion: 3,
      runId,
      startedAt: '2026-12-19T00:00:00.000Z',
      finishedAt: null,
      state: 'running',
      calls: 1,
      failures: 0,
      blocked: 0,
      truncated: false,
      activities: [{ kind: 'edit', calls: 1, failures: 0, blocked: 0 }],
      events: [
        {
          sequence: 1,
          kind: 'edit',
          state: 'running',
          startedAt: '2026-12-19T00:00:00.000Z',
          finishedAt: null,
          display: {
            type: 'tool',
            label: 'Editing PixelMascot.jsx',
            detail: null,
            sources: [],
            steps: [],
            change: null,
          },
        },
      ],
      context: null,
      goal: null,
    };

    await act(async () => {
      stream.enqueue(
        new TextEncoder().encode(
          'data: ' + JSON.stringify({ object: 'ods.task.activity', id: runId, pixel_task: task }) + '\n\n'
        )
      );
    });

    await waitFor(() => expect(within(pill).getByText('Editing PixelMascot.jsx')).toBeTruthy());

    fireEvent.click(within(pill).getByRole('button', { name: /stop/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/pixel/chat/cancel', expect.anything()));
    await waitFor(() => expect(screen.queryByTestId('process-pill')).toBeNull());
  });
});