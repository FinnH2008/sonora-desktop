import type { ReactNode } from 'react';
import type { DiscPlan } from '../../shared/disc.js';
import { SleeveBack, SleeveFront, SleeveLabel, SleeveSpine } from './Sleeve.js';
import type { DiscArt } from './useDiscArt.js';

/**
 * Eine CD-Hülle zum Drehen und Aufklappen, 142 mal 125 mal 10 Millimeter.
 * `--mm` bestimmt die Größe, `--lid` wie weit der Deckel offen steht.
 */
export function Case({
  plan,
  art,
  date = null,
  detail = 'full',
  disc,
}: {
  plan: DiscPlan;
  art: DiscArt;
  date?: string | null;
  /** `spine`: Von dieser Hülle sieht man nur den Rücken. */
  detail?: 'full' | 'spine';
  /** Ersetzt die Scheibe in der Schale. */
  disc?: ReactNode;
}) {
  const isFull = detail === 'full';
  return (
    <div className="cs-case">
      <div className="cs-side cs-left">
        <SleeveSpine plan={plan} art={art} />
      </div>
      {isFull ? (
        <>
          <div className="cs-side cs-right">
            <SleeveSpine plan={plan} art={art} />
          </div>
          <div className="cs-side cs-top" />
          <div className="cs-side cs-bottom" />
          <div className="cs-back">
            <SleeveBack plan={plan} art={art} date={date} />
          </div>
          <div className="cs-tray">
            {disc === undefined ? (
              <div className="cs-disc">
                <SleeveLabel plan={plan} art={art} />
              </div>
            ) : (
              disc
            )}
            <span className="cs-hub" />
          </div>
          <div className="cs-lid">
            <div className="cs-front">
              <span className="cs-hinge" />
              <div className="cs-booklet">
                <SleeveFront plan={plan} art={art} />
              </div>
              <span className="cs-gloss" />
            </div>
            <div className="cs-inside">
              <div className="cs-booklet">
                <SleeveBack plan={plan} art={art} date={date} />
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="cs-lid">
          <div className="cs-front">
            <span className="cs-hinge" />
          </div>
        </div>
      )}
    </div>
  );
}
