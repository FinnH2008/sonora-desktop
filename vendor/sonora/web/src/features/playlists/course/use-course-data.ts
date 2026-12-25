import type { Track, TrackAudioFeatures } from '@sonora/core';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { sonoraApi } from '../../../client.js';
import { buildCourse, type Course, type FeatureMap } from './course-model.js';

/** Der Server nimmt höchstens so viele Titel je Anfrage an. */
const BATCH_SIZE = 200;

interface CourseFacts {
  features: Record<string, TrackAudioFeatures | undefined>;
  years: Record<string, number>;
}

const NO_FACTS: CourseFacts = { features: {}, years: {} };

async function loadFacts(trackIds: readonly string[]): Promise<CourseFacts> {
  const batches = Array.from(
    { length: Math.ceil(trackIds.length / BATCH_SIZE) },
    (_, index) => trackIds.slice(index * BATCH_SIZE, (index + 1) * BATCH_SIZE),
  );
  const facts: CourseFacts = { features: {}, years: {} };
  for (const batch of batches) {
    const res = await sonoraApi.batchGetTrackFeatures(batch);
    for (const [trackId, features] of Object.entries(res.items)) {
      if (features) facts.features[trackId] = features;
    }
    Object.assign(facts.years, res.years);
  }
  return facts;
}

export interface CourseData {
  course: Course;
  features: FeatureMap;
  years: Readonly<Record<string, number>>;
  isLoading: boolean;
}

/** Tempo, Stimmung und Jahre zu einer Titelliste. */
export function useCourseData(tracks: readonly Track[]): CourseData {
  const ids = useMemo(
    () => [...new Set(tracks.map((track) => track.id))].sort(),
    [tracks],
  );
  const query = useQuery({
    queryKey: ['catalog', 'track-features', ids],
    enabled: ids.length >= 2,
    staleTime: 5 * 60_000,
    queryFn: () => loadFacts(ids),
    placeholderData: keepPreviousData,
    // Frisch eingelesene Musik wird nach und nach angehört.
    refetchInterval: ({ state }) =>
      state.data && Object.keys(state.data.features).length < ids.length * 0.9
        ? 30_000
        : false,
  });
  const { features, years } = query.data ?? NO_FACTS;
  const course = useMemo(
    () => buildCourse(tracks, features),
    [tracks, features],
  );
  return { course, features, years, isLoading: query.isLoading };
}
