// Polaris, the bot. Its star sits beside every forecast and every move it makes.

export const STAR_PATH = 'M0-11.5.8-.8 11.5 0 .8.8 0 11.5-.8.8-11.5 0-.8-.8Z';

export const STAR =
  `<svg class="polaris" viewBox="-12 -12 24 24" aria-hidden="true"><path d="${STAR_PATH}"/><circle r="2.6"/></svg>`;

// Its name with the star in front. &#8288; is an invisible joiner, so a line never
// ends between the two.
export const POLARIS = `${STAR}&#8288;Polaris`;
