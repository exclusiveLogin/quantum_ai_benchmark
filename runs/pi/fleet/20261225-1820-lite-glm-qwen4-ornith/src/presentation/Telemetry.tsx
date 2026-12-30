/**
 * Telemetry.tsx (T5): правая колонка — 4 панели сверху вниз по §1.2:
 * TERMINAL (лог), OSCЦИЛЛОГРАФ, ЭКЛАЙЗЕР-СПЕКТРОГРАФ, ЛОКУС.
 *
 * Один rAF на приложение: приборы не заводят свой цикл. Scene рисует сцену и
 * вызывает onFrame каждый кадр; App передаёт тот же вызов в Telemetry, которое
 * в этом же кадре рисует канвасы приборов (осциллограф/эквалайзер/локус) из
 * состояния engine и доменов stats.ts/log.ts. Лог — DOM, строки из
 * domain/log.ts, добавляются по таймеру.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import type { AppData, NodeId, Preset } from '../types';
import type { SceneEngine } from '../domain/engine';
import Terminal from './telemetry/Terminal';
import Oscilloscope, { OscilloscopeDrawHandle } from './telemetry/Oscilloscope';
import Equalizer, { EqualizerDrawHandle } from './telemetry/Equalizer';
import Locus, { LocusDrawHandle } from './telemetry/Locus';

export interface TelemetryProps {
  engine?: SceneEngine;
  data?: AppData;
  focus?: NodeId[];
  preset?: Preset;
}

export interface TelemetryHandle {
  renderFrame: (frame: { engine: SceneEngine; data: AppData; time: number }) => void;
}

const TelemetryInner = forwardRef<TelemetryHandle, TelemetryProps>(
  function TelemetryInner(props, ref): JSX.Element {
    const data = props.data;
    const engine = props.engine;

    const oscRef = useRef<OscilloscopeDrawHandle>(null);
    const eqRef = useRef<EqualizerDrawHandle>(null);
    const locusRef = useRef<LocusDrawHandle>(null);
    const focusRef = useRef<NodeId[]>(props.focus ?? []);

    useEffect(() => {
      focusRef.current = props.focus ?? [];
    }, [props.focus]);

    useImperativeHandle(
      ref,
      () => ({
        renderFrame: (frame: { engine: SceneEngine; data: AppData; time: number }): void => {
          const { engine: e, data: d } = frame;
          const focus = focusRef.current;
          oscRef.current?.draw(e, d);
          eqRef.current?.draw(e, d, focus);
          locusRef.current?.draw(e, d, focus);
        },
      }),
      [],
    );

    if (!data || !engine) {
      return (
        <div className="telemetry-skeleton" aria-hidden>
          <div className="telemetry-skeleton__row telemetry-skeleton__row--term" />
          <div className="telemetry-skeleton__row" />
          <div className="telemetry-skeleton__row" />
          <div className="telemetry-skeleton__row telemetry-skeleton__row--grow" />
        </div>
      );
    }

    return (
      <div className="telemetry">
        <Terminal data={data} preset={props.preset} />

        <Oscilloscope ref={oscRef} engine={engine} data={data} />

        <Equalizer
          ref={eqRef}
          engine={engine}
          data={data}
          focused={(props.focus ?? []) as string[]}
        />

        <Locus
          ref={locusRef}
          engine={engine}
          data={data}
          focused={(props.focus ?? []) as string[]}
        />
      </div>
    );
  },
);

export default TelemetryInner;
