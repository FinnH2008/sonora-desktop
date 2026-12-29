/** Unter welcher Kennung und welchem Namen andere Geräte dieses hier finden. */
export interface SpeakerOffer {
  id: string;
  name: string;
}

/**
 * Bietet sich dieses Gerät als Lautsprecher an? Ein Browser-Tab nie, er ist zu
 * schnell wieder zu. Die Desktop-App tauscht dieses Modul aus.
 */
export const speakerOffer: {
  read: () => SpeakerOffer | null;
  subscribe: (onChange: () => void) => () => void;
} = {
  read: () => null,
  subscribe: () => () => undefined,
};
