/**
 * What every setting in the panel does, in one place.
 *
 * Each entry is shown by the (i) button beside the setting. The text is meant
 * to be exact rather than encouraging: what the number is, in what units, what
 * it acts on, where it does nothing, and which other settings it trades
 * against. `related` names other entries by key; the panel links them.
 *
 * Keys are the `appState` names, so a test can check that every (i) in the
 * panel has an entry and every `related` key exists. Keep it that way: a hint
 * written next to the input it describes drifts the moment the code changes,
 * which is how "Tonal levels" came to be shown for styles that ignore it.
 */
export const PARAM_INFO = {
  // --- view -----------------------------------------------------------------
  lookDown: {
    label: 'Look down',
    units: 'degrees below level',
    what:
      'The angle the camera looks down at the map centre. 90 is straight down: the sheet is a true map, drawn exactly as the plan view always was. Lower tilts the camera back, so you see the land obliquely, as from an aircraft; near 0 you look along the ground at the horizon. The map tilts to match, and the map centre stays the point the camera aims at, so the map zoom still decides how much ground is framed there.',
    related: ['cameraAltitude', 'cameraExaggeration', 'heightScale', 'cameraMaxDistanceKm'],
  },
  cameraMode: {
    label: 'Camera',
    units: 'aimed at the map centre, or flown',
    what:
      'Aimed at the map centre is the camera the sheet has always had: it looks at the middle of the map, the map zoom decides how much ground it frames, and Camera altitude is its distance from there. Fly sets the camera down in the world instead: you choose where it stands, how high above sea level, which way it faces, how far down it looks and which lens it has, and the sheet shows what it sees. Switching to Fly places the camera where the aimed one stood, so the picture does not change. The map then shows the camera and what it sees; drag the map to move the camera, turn it to turn the camera. Switching back lets the map aim the camera again.',
    related: ['flyPosition', 'flyAltitude', 'flyHeading', 'flyLookDown', 'flyLens'],
  },
  flyPosition: {
    label: 'Camera position',
    units: 'degrees latitude and longitude',
    what:
      'The point on the ground the camera stands over, as decimal degrees (north and east are positive). It does not set the height: that is the altitude. Dragging the map moves it, and so does typing here; the map follows. Place camera from map puts it where the aimed camera stood.',
    related: ['flyAltitude', 'flyHeading', 'cameraMode'],
  },
  flyAltitude: {
    label: 'Camera altitude (above sea level)',
    units: 'metres above sea level',
    what:
      'How high the eye is above sea level, not above the ground: raising it moves the camera straight up and nothing else changes but the view. The camera is never under the ground. It stays at least 10 m above the ground it stands over, so a lower number is raised to that height (the panel says so), and moving it over higher ground lifts it, and keeps it lifted. The height above the ground is shown beside it once the elevation there has loaded. The slider runs from sea level to 36,000 km (geostationary orbit, the whole Earth in view) on a log scale; shift-scroll over the map or in Frame climbs and lowers it too. Very high up the drawing is a flat world map, not a globe.',
    related: ['flyPosition', 'flyLookDown', 'cameraMode'],
  },
  flyHeading: {
    label: 'Camera heading',
    units: 'degrees clockwise from north',
    what:
      'Which way the camera faces: 0 is north, 90 east, 180 south, 270 west. Turning it turns the camera where it stands. Rotating the map sets it, and typing it turns the map to match.',
    related: ['flyLookDown', 'flyPosition', 'cameraMode'],
  },
  flyLookDown: {
    label: 'Camera look-down',
    units: 'degrees below level',
    what:
      'How far down the camera tilts, where it stands: 0 looks level at the horizon, 90 straight down. Up to 89.5, as straight down is the plain map view. Unlike the aimed camera it never changes the position or the height. Looking level there is no point on the ground the camera is aimed at, so the map shows only the camera.',
    related: ['flyHeading', 'flyLens', 'cameraMode'],
  },
  flyLens: {
    label: 'Camera lens',
    units: 'mm, as on a full-frame camera',
    what:
      'The focal length across the width of the sheet, as for a 36 mm wide frame. 24 and 35 are wide and take in a lot; 50 is close to what the eye sees, about 40 degrees; 85 to 200 are long and pick out a distant ridge. Changing it only changes how much of the view the sheet takes in: the camera does not move.',
    related: ['flyLookDown', 'cameraMaxDistanceKm', 'cameraMode'],
  },
  cameraAltitude: {
    label: 'Camera altitude',
    units: 'metres above the ground the camera aims at',
    what:
      'How high the camera is, which sets how strong the perspective is — not how much ground you see; the map zoom sets that. Match the zoom (the default) moves the camera with the zoom so that the lens stays a normal 45°, whatever you frame; untick it to set the height yourself. High up, the camera is far from what it frames and needs a long lens, so the view is nearly flat, like a map. Low down it is close and needs a wide lens: near ground looms, far ground shrinks, and peaks lean away from the centre. The lens this needs is shown beneath. Does nothing straight down (90°), where the sheet is drawn as a true map.',
    related: ['lookDown', 'cameraMaxDistanceKm'],
  },
  cameraMaxDistanceKm: {
    label: 'Max distance',
    units: 'km from the camera',
    what:
      'The farthest ground drawn, up to 3000 km. Only matters when the camera looks far enough towards the horizon that the view would otherwise run on for ever; looking steeply down, the view ends at the top of the sheet first and this does nothing. The far edge of the drawn ground is drawn as the skyline when it is the view\'s limit. A real camera cannot see past the horizon, which is about 420 km from 12 km up, however far this is set: to draw a coast beyond it, lower Earth curvature.',
    related: ['lookDown', 'showSkyline', 'distantDetail', 'cameraCurvature'],
  },
  cameraCurvature: {
    label: 'Earth curvature',
    units: 'per cent',
    what:
      'How much of the Earth\'s curvature the camera keeps. At 100 the ground falls away below the horizon as it really does, so land beyond it is hidden: from 12 km up the horizon is about 420 km away, and a coast further off than that does not appear however large Max distance is. At 0 the ground is flat and everything out to Max distance can be drawn, which is what a map of a distant coast wants. In between brings the horizon in or pushes it out.',
    related: ['cameraMaxDistanceKm', 'lookDown', 'cameraAltitude'],
  },
  cameraExaggeration: {
    label: 'Exaggeration',
    units: 'times the real height',
    what:
      'Stretches the relief vertically in the tilted (camera) views, before the camera sees it, so it changes what hides what as well as how tall things look. Looking steeply down, height is foreshortened by the cosine of the angle, which is why this goes up to 10. Has no effect straight down (90°), where relief is shown by Relief height instead.',
    related: ['heightScale', 'lookDown', 'sunAzimuth'],
  },
  distantDetail: {
    label: 'Distant detail',
    units: '0 to 1',
    what:
      'How much detail to keep in the distance in tilted views. For ridge lines: 0 spaces them evenly on the paper, which packs the foreground and leaves a far range only two or three lines; 1 spaces them in proportion to distance, which gives far ranges their lines but packs flat distant ground into a grey band. For contours, streamlines and hatching it is how close together they may get on the paper: at 1 every line is kept however crowded, and lower values drop every second contour level, then every fourth, and thin streamlines where they would run into a solid blob (0.5 keeps them about 1.5 mm apart on the paper, 0 about 3 mm). Straight down (90°) rows are evenly spaced and this does nothing.',
    related: ['lineDensity', 'depthBands', 'cameraMaxDistanceKm'],
  },
  depthBands: {
    label: 'Depth bands',
    units: '1, 2 or 3',
    what:
      'Splits every layer of a tilted view by distance into near, (middle) and far groups, each its own layer in the SVG. Plot them with different pens — a heavier or darker one in front, a fine or light one behind — to get the plotter\'s version of haze. The split is in proportion to distance, not in equal kilometres. 1 keeps one layer per algorithm.',
    related: ['distantDetail', 'cameraMaxDistanceKm'],
  },
  showSkyline: {
    label: 'Skyline',
    units: 'on/off, pen',
    what:
      'In tilted views, draws the top edge of the land against the sky as its own layer, twice over by default so it reads heavier. Only real terrain makes a skyline: where the drawn ground simply stops at the side or far edge of the sampled area, no line is drawn.',
    related: ['cameraMaxDistanceKm'],
  },

  // --- terrain --------------------------------------------------------------
  layerTechniques: {
    label: 'Algorithms',
    units: 'one or more, each its own layer with its own pen',
    what:
      'How the terrain is turned into lines. Several can be drawn on one sheet; each gets its own layer and pen (colour and width in mm, which is the pen tip you will plot with, used for the preview). Ridge lines draw the relief as lifted profiles; the others are planar (contours, streamlines, hachures, banded hachures, shading, rivers and lakes) and lie on the ground unless draped.',
    related: ['drape', 'terrainSmoothing', 'detail'],
  },
  drape: {
    label: 'Drape',
    units: 'on/off',
    what:
      'Straight down (90°), lifts the planar drawings — contours, hachures, shading, streamlines — onto the same relief the ridge lines are lifted by, and cuts them where nearer relief hides them. Off, they lie flat on the sheet under the ridge lines, overlapping as ink does. Works without ridge lines selected: the relief still hides, it is just not drawn. It turns on by itself when ridge lines and a planar layer are first selected together, since the two cannot line up otherwise; untick it after and it stays off. Tilted views are always draped, since the camera sees the ground itself.',
    related: ['heightScale', 'occlude', 'layerTechniques'],
  },
  maskMode: {
    label: 'Mask',
    units: 'none, include or exclude',
    what:
      'Limits where this layer draws, by height and by steepness. Include draws the layer only where the ground meets every limit set; Exclude draws it everywhere else. None draws it everywhere. The ground outside the mask is treated like sea: lines stop at its edge, and in the camera view the skyline does not follow it, since the mask is not part of the land. The first ridge-line layer is the relief the other layers are draped on, so while the sheet is draped it is drawn whole whatever its mask.',
    related: ['maskElevation', 'maskSlope', 'oceanLevel'],
  },
  maskElevation: {
    label: 'Mask elevation',
    units: 'metres, minimum and maximum',
    what:
      'The heights the mask acts on, read from the ground after the ocean level cut. Leave a limit empty to leave that end open: a minimum of 1500 alone is everything above 1500 m. With both empty the mask does not look at height. Together with a slope range, a place must meet both.',
    related: ['maskMode', 'maskSlope', 'oceanLevel'],
  },
  maskSlope: {
    label: 'Mask slope',
    units: 'degrees, minimum and maximum',
    what:
      'The steepness the mask acts on, in degrees from level (0) to a cliff (90), measured on the smoothed ground in real units, so it does not change with the detail. Leave a limit empty to leave that end open: a minimum of 35 alone is everything steeper than 35 degrees. With both empty the mask does not look at steepness. Together with an elevation range, a place must meet both.',
    related: ['maskMode', 'maskElevation', 'terrainSmoothing'],
  },
  maskAreas: {
    label: 'Mask areas',
    units: 'polygons drawn on the map',
    what:
      'Outlines drawn on the map that limit where this layer draws. Press Draw area, click the map for each corner, and finish by double-clicking or by clicking the first corner again (Escape cancels). While drawing, the drawn sheet is lifted away so the map underneath shows. With Include the layer draws only inside the areas; with Exclude it draws everywhere except inside them. Several areas add up, and they combine with the elevation and slope limits: a place must meet all of them. Areas can be added and deleted, not reshaped.',
    related: ['maskMode', 'maskElevation', 'maskSlope'],
  },
  demSource: {
    label: 'Elevation data',
    units: 'source',
    what:
      'Where the heights come from. Terrarium is the AWS terrain tiles: worldwide, no key, between about 2 m (UK, parts of Europe) and 30 m (most of the world) per sample at the finest zoom.',
    related: ['detail'],
  },
  detail: {
    label: 'Detail',
    units: 'samples across the longer side',
    what:
      'How finely the terrain is sampled. Every size on this panel is in millimetres of paper, so raising this resolves more of the data without changing how big anything is drawn. It costs time and, past the data\'s own resolution, adds nothing: the source line under "This plot" shows how much ground a sample covers.',
    related: ['terrainSmoothing', 'demSource'],
  },
  terrainSmoothing: {
    label: 'Terrain smoothing',
    units: 'mm of paper (Gaussian sigma)',
    what:
      'Blurs the ground once, before anything is drawn. Every algorithm, the ridge lines, the relief that drapes and tracks are lifted onto, and the shading all read this one surface, so they agree with each other. It removes the stair-steps of elevation data sampled finer than it was measured, which otherwise make every line wobble. Raise it for calmer, more generalised lines; 0 draws the raw data. In tilted views it is measured at the map centre and held constant on the ground, so far ground, which is smaller on paper, is smoothed less on paper.',
    related: ['detail', 'tanakaClasses', 'toneThreshold'],
  },
  lineDensity: {
    label: 'Line count',
    units: 'ridge lines across the sheet',
    what:
      'How many ridge lines are drawn from the near edge of the sheet to the far one. In tilted views these are lines of equal distance from the camera, spaced as Distant detail says. Also sets the base spacing of shading in tilted views, which subdivides the gaps between them. Ignored while a Line distance is set.',
    related: ['ridgeSpacing', 'heightScale', 'distantDetail', 'hatchLevels'],
  },
  ridgeSpacing: {
    label: 'Line distance',
    units: 'mm on the paper, or blank',
    what:
      'Ridge lines by distance instead of by count: as many lines as fit with this much paper between them, up to 800. Looking straight down that is the sheet\'s height over the distance. In tilted views it is measured down the middle of the sheet over level ground and kept the same all the way up, so a far range gets exactly the lines the paper has room for and Distant detail no longer spaces the ridge lines; hills then move lines from there. Set it to the closest spacing your pen and paper hold clean (the test sheet\'s line-spacing block). Blank uses Line count.',
    related: ['lineDensity', 'distantDetail', 'hatchSpacing'],
  },
  bridgeGap: {
    label: 'Close gaps under',
    units: 'mm on the paper',
    what:
      'In tilted views a ridge line is cut wherever nearer ground hides it, and from high up many of those cuts are slivers: a small knoll seen edge on hides less of the line behind it than the pen is wide, and the line plots as dashes and dots. Pieces of the same line closer than this, and pointing at each other, are drawn as one line across the gap. 0 keeps every cut, the broken engraved look. About the pen width joins the slivers and leaves the real breaks behind ridges. Looking straight down it does nothing.',
    related: ['ridgeSpacing', 'occlude', 'minStrokeLength'],
  },
  heightScale: {
    label: 'Relief height',
    units: 'mm up the page for the full elevation range',
    what:
      'How far the highest ground is lifted above the lowest on the paper, for the ridge lines and anything draped. This is a drawing convention, not a camera: the sheet stays a map, and heights are pushed up the page. In tilted views it fades out as the real perspective takes over, from full at 90° to half at 60° and none at 30° and below, where Exaggeration is what shapes the relief. The sheet is over-plotted below its near edge by this much so a lifted near peak does not leave blank paper beneath it.',
    related: ['lineDensity', 'drape', 'cameraExaggeration', 'occlude'],
  },
  oceanLevel: {
    label: 'Ocean level',
    units: 'metres',
    what:
      'Ground at or below this height is treated as water: no algorithm draws on it, and it does not count towards the elevation range the relief and contours are scaled from. Terrarium carries real bathymetry, so on a coastal sheet this is what stops kilometres of seabed being drawn and scaled as if it were land. Raise it to flood a valley or a lake.',
    related: ['heightScale', 'contourCount'],
  },
  occlude: {
    label: 'Hide what is behind',
    units: 'on/off',
    what:
      'Straight down (90°), cuts each ridge line where a nearer, lifted line passes in front of it, so the relief reads as solid. Off, every profile is drawn in full and they overlap like a wire-frame. Tilted views always hide what is behind.',
    related: ['heightScale', 'drape'],
  },

  // --- contours ----------------------------------------------------------------
  contourInterval: {
    label: 'Interval',
    units: 'metres between contours',
    what:
      'A fixed vertical spacing between contour lines, measured from sea level. Leave empty to choose one automatically from Contours, if auto. Applies to all three contour algorithms in every view.',
    related: ['contourCount', 'oceanLevel'],
  },
  contourCount: {
    label: 'Contours, if auto',
    units: 'roughly how many',
    what:
      'With no interval set, the elevation range of the drawn ground is divided by this, and rounded to the nearest interval paper maps actually use (1, 2, 5, 10, 20, 25, 50, 100 m...). So the real count is close to this but not exactly it. Ignored when Interval is set.',
    related: ['contourInterval', 'oceanLevel'],
  },
  sunFollowsView: {
    label: 'Light',
    units: 'follows the view, or fixed',
    what:
      'Where the light comes from, for the shading, the Tanaka contours and the banded hachures. Following the view, it comes from the top left of the sheet straight down, as every printed relief map is lit (lit from below, the eye reads hills as hollows), and swings round behind your left shoulder as the view tilts, so the faces you are looking at are the lit ones: from the left at 60°, from behind the left shoulder at 30° and below. It turns smoothly, so nothing jumps between the flat map and the camera. Untick it to fix the sun at a compass bearing instead, which stays on the same slopes however the map is turned.',
    related: ['sunAzimuth', 'lookDown', 'tanakaClasses'],
  },
  sunAzimuth: {
    label: 'Sun bearing',
    units: 'degrees clockwise from true north',
    what:
      'A fixed light, as a compass bearing: 315 is from the north-west. It is tied to the ground, not the sheet, so turning the map turns the light with it. On a north-up map seen from above, 315 is the cartographic convention; on a turned or tilted one, the same bearing may light the faces turned away from you, which reads as flat or inside out. Light that follows the view avoids that.',
    related: ['sunFollowsView', 'tanakaClasses', 'toneThreshold'],
  },
  weightMode: {
    label: 'Heavier lines by',
    units: 'passes or pen',
    what:
      'For the algorithms that vary line weight (Tanaka, contours by level): either draw the heavier groups several times over with one pen — the first number sets how many passes the heaviest group gets, the second how far apart the passes are drawn — or give each group its own wider pen, which means changing pens between layers. Passes drawn on top of each other add no ink on some papers, so they are drawn side by side instead, centred on the line, that far apart (0.1 mm by default, which the test sheet shows runs together into one line); each pass then adds about that much width, so three passes of a 0.25 mm pen give a line about 0.45 mm wide. Set the distance to 0 to retrace the same path. The preview shows the wider line; the extra passes are made when the SVG is exported. Passes cost plotting time; pens cost your attention.',
    related: ['tanakaClasses', 'penProfile'],
  },
  tanakaClasses: {
    label: 'Weight classes',
    units: '1 to 6',
    what:
      'How many line weights the Tanaka contours use. A contour is heavier where the slope it lies on faces away from the light, so the relief seems to stand out of the paper. Each class is its own layer. The weight is averaged along each line over a short stretch so it changes calmly rather than flickering.',
    related: ['sunAzimuth', 'weightMode', 'terrainSmoothing'],
  },

  // --- flow ---------------------------------------------------------------------
  separation: {
    label: 'Line spacing',
    units: 'mm between lines',
    what:
      'For streamlines, the distance kept between neighbouring lines everywhere: a new line is started only where there is room, and stops when it comes closer than this to another. The result is even in density by design, so it shows direction, not height. For hachures it is the spacing between the slope lines that are then cut into strokes.',
    related: ['hachureMinStroke', 'hachureGap'],
  },
  curvatureDirection: {
    label: 'Strokes run',
    units: 'across or along the form',
    what:
      'For curvature streamlines: which way the strokes follow how the ground bends. Across the form, they run the way the ground bends most, so they hoop round a ridge and across a valley like the lines of an engraving. Along the form, they run the way it bends least, so they comb out along the ridges and down the valleys. Either way the spacing between strokes is even.',
    related: ['curvatureScale', 'curvatureThreshold', 'separation'],
  },
  curvatureScale: {
    label: 'Form scale',
    units: 'mm',
    what:
      'For curvature streamlines: how far the ground is blurred before its bending is measured, in millimetres of paper. Bending is a second difference, which picks up every grain in the data, so this is also the size of the forms the strokes follow: small follows every spur and gully, large only the main ridges.',
    related: ['curvatureDirection', 'curvatureThreshold', 'terrainSmoothing'],
  },
  curvatureThreshold: {
    label: 'Least bending',
    units: '0 to 1',
    what:
      'For curvature streamlines: ground that bends less than this share of the sheet\'s strongest bending is left white, so even slopes and flat floors stay as paper. The strongest is measured on the sheet itself (the 98th percentile), so the same value suits any area and any zoom. 0 draws everywhere the ground bends at all.',
    related: ['curvatureDirection', 'curvatureScale'],
  },
  shadowAltitude: {
    label: 'Sun height',
    units: 'degrees above the horizon',
    what:
      'For cast shadow: how high the sun stands. The direction is the sheet\'s light; this is only for the shadows, because a shadow thrown across a valley needs a low sun, and the shading\'s 45° throws almost none. Lower gives longer shadows that reach across valleys; higher keeps only the faces turned away from the sun. Heights are exaggerated as the shading\'s are, so the shadows agree with it. At 0 or below nothing is lit and nothing is drawn.',
    related: ['shadowFill', 'shadowLine', 'sunAzimuth'],
  },
  shadowFill: {
    label: 'Fill',
    units: 'along contours, fixed angle or none',
    what:
      'For cast shadow: how the shadow is hatched. Along the contours follows the ground, as engraved shading does; a fixed angle draws straight rules, the plainer look of a shadow on a technical drawing (only in the map view: the camera view always follows the contours); none leaves only the line along the edge of the shadow.',
    related: ['shadowSpacing', 'shadowAngle', 'shadowLine'],
  },
  shadowSpacing: {
    label: 'Hatch spacing',
    units: 'mm between lines',
    what:
      'For cast shadow: the distance between the hatch lines inside a shadow. The spacing is the same everywhere in the shadow: a shadow is either there or not, so it has no tone to follow.',
    related: ['shadowFill', 'separation'],
  },
  shadowAngle: {
    label: 'Hatch angle',
    units: 'degrees',
    what:
      'For cast shadow with a fixed-angle fill: the angle of the rules, measured on the sheet. Only in the map view.',
    related: ['shadowFill', 'shadowSpacing'],
  },
  shadowLine: {
    label: 'Shadow line',
    units: 'on or off',
    what:
      'For cast shadow: draws the edge of the shadow, where the sunlight stops, with the layer\'s second pen. With no fill it is the whole drawing: a line that wraps the ground where light turns to dark, whether the dark is a shadow thrown by a ridge or a slope turned from the sun.',
    related: ['shadowFill', 'shadowAltitude'],
  },
  crossDirections: {
    label: 'Directions',
    units: '1 to 4',
    what:
      'For engraving cross-hatch: how many directions of hatching build up the shadow. The first is drawn in the faintest shadow, the next where it is darker, and so on: with three, they start at a quarter, a half and three quarters of full shadow. Each direction has its own pen, so a deeper layer can be a darker or finer one. Level ground and faces turned to the light stay white.',
    related: ['crossSpacing', 'crossStrokes', 'sunAzimuth'],
  },
  crossSpacing: {
    label: 'Hatch spacing',
    units: 'mm between lines',
    what:
      'For engraving cross-hatch: the distance between neighbouring strokes of one direction. The tone comes from how many directions overlap, not from the spacing, so it is the same everywhere a direction is drawn.',
    related: ['crossDirections', 'crossStrokes'],
  },
  crossStrokes: {
    label: 'Strokes',
    units: 'following the ground or straight',
    what:
      'For engraving cross-hatch: following the ground bends each direction with the terrain, the first along the contours, the second down the slope, the third and fourth across the slope at 45°. Straight rules are the etched-plate look, at the hatch angle and then 90°, 45° and 135° from it. The camera view always follows the ground: a straight rule on the map is not straight in perspective.',
    related: ['crossAngle', 'crossDirections'],
  },
  crossAngle: {
    label: 'Hatch angle',
    units: 'degrees',
    what:
      'For engraving cross-hatch with straight rules: the angle of the first direction, measured on the sheet. The others are 90°, 45° and 135° from it.',
    related: ['crossStrokes'],
  },
  cliffSlope: {
    label: 'Cliff from',
    units: 'degrees of slope',
    what:
      'For rock and scree: ground at least this steep is drawn as rock, with short strokes straight down it, longer on steeper rock. The slope is measured on the real ground, so a cliff is a cliff on any sheet; a zoomed-out sheet averages a cliff into the ground round it and shows less rock.',
    related: ['screeSlope', 'rockLength', 'rockSpacing'],
  },
  screeSlope: {
    label: 'Scree from',
    units: 'degrees of slope',
    what:
      'For rock and scree: ground from this steepness up to the cliff is scree, drawn as dots that grow more likely toward the cliff, so the debris thickens where it falls from. Set it as high as the cliff to draw rock alone.',
    related: ['cliffSlope', 'screeDensity'],
  },
  rockSpacing: {
    label: 'Spacing',
    units: 'mm',
    what:
      'For rock and scree: the grid the rock strokes and scree dots are placed on, each nudged at random within its cell so the grid does not show. Smaller is denser, and slower to plot.',
    related: ['rockLength', 'screeDensity'],
  },
  rockLength: {
    label: 'Stroke length',
    units: 'mm',
    what:
      'For rock and scree: the base length of a rock stroke. Steeper rock gets longer strokes: about 1.1 times this on a 40° cliff, rising to 1.8 times on a sheer face.',
    related: ['rockSpacing', 'cliffSlope'],
  },
  screeDensity: {
    label: 'Scree density',
    units: '0 to 1',
    what:
      'For rock and scree: the chance of a dot in a cell just below the cliff. It falls off toward the foot of the scree. 0 draws no scree.',
    related: ['screeSlope', 'rockSpacing', 'dotLength'],
  },
  featureShow: {
    label: 'Draw',
    units: 'ridges, valleys or both',
    what:
      'For ridge and valley lines: which of the two to draw. Ridges are the crests, where the ground bends down on both sides and stands above the land round it; valleys are the floors, where it bends up and lies below. Each has its own pen.',
    related: ['featureScale', 'featureThreshold'],
  },
  featureScale: {
    label: 'Form scale',
    units: 'mm',
    what:
      'For ridge and valley lines: how far the ground is blurred before its bending is measured, in millimetres of paper. Small finds every spur and gully; large only the main crests and valleys. The ground round a point, against which it must stand high (a ridge) or low (a valley), is four times as wide.',
    related: ['featureThreshold', 'featureMinLength', 'terrainSmoothing'],
  },
  featureThreshold: {
    label: 'Strength',
    units: '0 to 1',
    what:
      'For ridge and valley lines: how sharp a crest or floor must be to start a line, as a share of the sharpest on the sheet (its 98th percentile), so the same value suits any area. A line carries on through ground down to half as sharp, so a crest that softens for a stretch is not broken there. Higher draws only the most marked ones.',
    related: ['featureScale', 'featureMinLength'],
  },
  coastSmoothing: {
    label: 'Softening',
    units: 'mm',
    what:
      'For the coastline: how far the shape of the land is blurred before the coast is traced, in millimetres of paper. Small follows every cove and rock; large draws the broad shape of the shore, and narrow inlets and spits close up. The line is then pulled onto the last land sample wherever it falls just over the water, so it lies on the ends of the ridge lines.',
    related: ['coastMinSize', 'coastEdges', 'oceanLevel'],
  },
  coastMinSize: {
    label: 'Smallest island',
    units: 'mm across',
    what:
      'For the coastline: land whose longer side is shorter than this on the paper is not outlined. Its ridge lines are still drawn; only the outline is left off, so a scatter of rocks does not each get a ring.',
    related: ['coastSmoothing'],
  },
  coastEdges: {
    label: 'Sheet edges',
    units: 'choice',
    what:
      'For the coastline: where land runs off the sheet, whether the outline carries on along the edge. Every edge (the default) frames the land all round, so a bay running off the top joins the frame instead of floating; on a raised sheet the top is drawn along the line the drawing is cut at. Sides draws only the left and right edges (where the ridge lines end); coast only stops at the edge.',
    related: ['coastSmoothing'],
  },
  seaWaveStyle: {
    label: "Wave style",
    units: null,
    what:
      "For the sea: one setting from flat to curly. 0 draws plain lines across the water, like the ridge lines carried on; up to a third the line swells into a gentle wave; then it breaks into separate crests with gaps between; past two thirds each crest curls over at the front, and beads (single dots) appear in the gaps, one and then two. The crests stay where they are as you move it.",
    related: ['seaWaveSize', 'seaSeed'],
  },
  seaWaveSize: {
    label: "Wave size",
    units: "mm",
    what:
      "For the sea: how tall a wave is on the paper, and so how long (a crest is about three times as long as it is tall). The same at the back of a raised sheet as at the front.",
    related: ['seaWaveStyle'],
  },
  seaJoin: {
    label: "Join to ridge lines",
    units: null,
    what:
      "For the sea: put the wave lines on the ridge-line rows, so each one starts exactly where a ridge line meets the coast. The two are separate strokes (they can be different pens), touching at the shore. With no ridge lines on the sheet, or in the camera view, the spacing below is used instead.",
    related: ['seaJoinEvery', 'seaSpacing'],
  },
  seaJoinEvery: {
    label: "Every nth row",
    units: null,
    what:
      "For the sea, when joined: 1 puts a wave line on every ridge row, 2 on every other one, 3 on every third, so the sea can be lighter than the land and still meet it.",
    related: ['seaJoin'],
  },
  seaSpacing: {
    label: "Line spacing",
    units: "mm",
    what:
      "For the sea, when not joined to the ridge lines: the gap between wave lines on the paper.",
    related: ['seaJoin', 'seaCoastGap'],
  },
  seaCoastGap: {
    label: "Keep clear of coast",
    units: "mm",
    what:
      "For the sea, when not joined: how far the wave lines stop short of the land, so they do not run into the coastline. Joined lines always touch the shore.",
    related: ['seaSpacing'],
  },



  seaBoats: {
    label: "Boats",
    units: "count",
    what:
      "For the sea: how many boats to scatter over the water. Each is generated from a seed, which decides everything about it: what it is (a rowing boat, a sloop, a schooner, a brig, a full-rigged ship, a galleon, a steamer, a tug, a paddle steamer or a surfaced submarine), its proportions, its rig and which way it faces. They are placed only on open water (clear of the coast, the sheet edge and land in front), apart from each other, with the waves cleared round them. If the sea is too small for them all, as many as fit are drawn.",
    related: ['seaBoatSeeds', 'seaBoatSize'],
  },
  seaBoatSize: {
    label: "Boat size",
    units: "mm across",
    what:
      "For the sea: how wide each boat is on the paper, bowsprit included. A bigger boat gets more detail, as far as the Motifs pen allows: every part is drawn only if it leaves a pen width of clear paper to the strokes beside it, so with a thick pen portholes and sail seams go first, then sails, and a small boat with a thick pen becomes a simpler one (a ship a brig, a brig a sloop).",
    related: ['seaBoats'],
  },
  seaBoatSeeds: {
    label: "Boat seeds",
    units: null,
    what:
      "For the sea: the boats to draw, as seeds separated by commas: numbers, or words (a ship's name works). The boats are dealt round them, so 4 boats from \"3, 8\" are two of boat 3 and two of boat 8, alike. Leave it empty for a different boat each time, from the sea's seed.",
    related: ['seaBoats', 'seaSeed'],
  },
  seaPeriscopes: {
    label: "Periscopes",
    units: "count",
    what:
      "For the sea: how many periscopes to scatter over the water, each with a little foam where it cuts the water. Placed like the boats.",
    related: ['seaPeriscopeSize'],
  },
  seaPeriscopeSize: {
    label: "Periscope size",
    units: "mm tall",
    what:
      "For the sea: how tall each periscope stands above the water. Too thin for the Motifs pen to draw two lines, the tube is drawn as one.",
    related: ['seaPeriscopes'],
  },
  seaMonsters: {
    label: "Sea monsters",
    units: "count",
    what:
      "For the sea: how many sea monsters to scatter over the water. Each is put together from a seed, after the old charts: a sea serpent's humps and neck, a dolphin-headed beast with a coiled tail and fan fin, a maned beast with flippers on the water, a kraken's tentacles, or a lone coiled tail. Heads, horns (curved, or a narwhal's), crests, fins and flippers are chosen from the seed too. Placed like the boats.",
    related: ['seaMonsterSeeds', 'seaMonsterSize', 'seaMonsterSurround'],
  },
  seaMonsterSize: {
    label: "Sea monster size",
    units: "mm across",
    what:
      "For the sea: how wide each sea monster is on the paper, with what surrounds it. It is drawn in three steps of detail, its outline, then its eyes, teeth, ribs, claws and suckers, then its scales and shading, each step only where the Motifs pen leaves room: smaller, or with a thicker pen, it keeps its outline and loses its scales first. Scales and shading wait until the body is about thirty pen widths wide.",
    related: ['seaMonsters'],
  },
  seaMonsterSeeds: {
    label: "Sea monster seeds",
    units: null,
    what:
      "For the sea: the sea monsters to draw, as seeds separated by commas, dealt round as the boat seeds are. Leave it empty for a different monster each time.",
    related: ['seaMonsters', 'seaSeed'],
  },
  seaMonsterSurround: {
    label: "Round each monster",
    units: null,
    what:
      "For the sea: what surrounds each sea monster on the water. Fog lies in billows over its foot and hides the waves behind; a whirlpool turns under it; ripples spread round it; a splash is thrown up at its sides. Left to the seed, each monster gets its own, often nothing. Whatever is chosen, the monster's body is drawn smaller to leave room, so a monster keeps its size whether or not the pen can draw the fog.",
    related: ['seaMonsters', 'seaMonsterSize'],
  },
  seaSharks: {
    label: "Shark fins",
    units: "count",
    what:
      "For the sea: how many shark fins to scatter over the water. They are placed at random from the seed, only on open water (clear of the coast, the sheet edge and land in front), apart from each other, with the waves cut away beneath. If the sea is too small for them all, as many as fit are drawn.",
    related: ['seaSharkSize', 'seaSeed'],
  },
  seaWhirlpools: {
    label: "Whirlpools",
    units: "count",
    what:
      "For the sea: how many whirlpools to scatter over the water. They are placed at random from the seed, only on open water (clear of the coast, the sheet edge and land in front), apart from each other, with the waves cut away beneath. If the sea is too small for them all, as many as fit are drawn.",
    related: ['seaWhirlpoolSize', 'seaSeed'],
  },
  seaWhales: {
    label: "Whales",
    units: "count",
    what:
      "For the sea: how many whales to scatter over the water. They are placed at random from the seed, only on open water (clear of the coast, the sheet edge and land in front), apart from each other, with the waves cut away beneath. If the sea is too small for them all, as many as fit are drawn.",
    related: ['seaWhaleSize', 'seaSeed'],
  },



  seaSharkSize: {
    label: "Shark fin size",
    units: "mm across",
    what:
      "For the sea: how wide each of these is on the paper. Each kind has its own size, so boats can be small and whirlpools large on one sheet.",
    related: ['seaSharks'],
  },
  seaWhirlpoolSize: {
    label: "Whirlpool size",
    units: "mm across",
    what:
      "For the sea: how wide each of these is on the paper. Each kind has its own size, so boats can be small and whirlpools large on one sheet.",
    related: ['seaWhirlpools'],
  },
  seaWhaleSize: {
    label: "Whale size",
    units: "mm across",
    what:
      "For the sea: how wide each of these is on the paper. Each kind has its own size, so boats can be small and whirlpools large on one sheet.",
    related: ['seaWhales'],
  },
  seaWhirlTurns: {
    label: "Whirlpool turns",
    units: null,
    what:
      "For the sea: how many times each arm of a whirlpool winds round. More turns pack the spiral tighter; above about four at 10 mm it nears a solid patch.",
    related: ['seaWhirlArms', 'seaWhirlOpenness'],
  },
  seaWhirlArms: {
    label: "Whirlpool arms",
    units: null,
    what:
      "For the sea: 1 to 3 spirals wound into each other. Each arm is one stroke.",
    related: ['seaWhirlTurns'],
  },
  seaWhirlOpenness: {
    label: "Whirlpool openness",
    units: null,
    what:
      "For the sea: how the spiral opens out. 1 spaces the coils evenly; higher gives a tight eye in the middle and wide coils at the rim.",
    related: ['seaWhirlTurns'],
  },
  seaSeed: {
    label: "Seed",
    units: null,
    what:
      "For the sea: change it for a different scatter of motifs and a different rhythm of crests. The same seed always gives the same sea.",
    related: ['seaWaveStyle'],
  },
  featureMinLength: {
    label: 'Shortest line',
    units: 'mm',
    what:
      'For ridge and valley lines: lines shorter than this are left out, which takes away the small crests on every bump and keeps the ones that run.',
    related: ['featureThreshold'],
  },
  hachureMinStroke: {
    label: 'Shortest stroke',
    units: 'mm',
    what:
      'Hachures are short strokes down the slope: shortest on the gentlest ground drawn, longest on the steepest, so length carries steepness. This is the shortest, used on the gentlest ground. The range is taken from the steepness actually present on the sheet, so contrast is spent where the terrain varies. Strokes shorter than about 1 mm blot with a Cricut pen.',
    related: ['hachureMaxStroke', 'hachureGap', 'separation', 'minStrokeLength'],
  },
  hachureMaxStroke: {
    label: 'Longest stroke',
    units: 'mm',
    what:
      'The longest hachure stroke, used on the steepest ground drawn. Together with the shortest stroke it sets how much length can say about steepness: a wide range gives strong contrast, a narrow one an even texture. Longer strokes need more room between neighbours (see Line spacing).',
    related: ['hachureMinStroke', 'hachureGap', 'separation'],
  },
  hachureGap: {
    label: 'Stroke gap',
    units: 'mm',
    what:
      'The break between successive hachure strokes along a slope line: 0.6 times this on the steepest ground drawn, rising to 1.6 times it on the gentlest, so steep ground reads darker. Level ground is left blank, which is the convention.',
    related: ['hachureMinStroke', 'separation'],
  },
  hachureSpacing: {
    label: 'Hachure spacing',
    units: 'mm',
    what:
      'For banded (Lehmann) hachures: the gap between neighbouring strokes along each band. The strokes are evenly spaced whatever the slope, as the engravers drew them, so the tone comes from their length, not their density. Strokes from small summit rings are left out, so a peak shows as a white cap rather than a starburst. Shadowed strokes go to a second layer, drawn heavier: see Heavier lines by.',
    related: ['bandInterval', 'weightMode', 'sunAzimuth'],
  },
  bandInterval: {
    label: 'Band interval',
    units: 'metres; blank picks one',
    what:
      'For banded hachures: the height between the auxiliary contours that cut the slope into rows. Each stroke runs from one to the next, so its length is the horizontal distance between them, short on steep ground and long on gentle. Blank chooses the interval that makes a stroke on the median slope about three spacings long. Nothing on level ground: flatter than 3° is left white.',
    related: ['hachureSpacing', 'contourInterval'],
  },
  riverCatchment: {
    label: 'Rivers from',
    units: 'percent of the ground on the sheet',
    what:
      'For rivers and lakes: how much ground must drain through a point before a river is drawn there, as a share of all the ground on the sheet, so the same value gives a similar density of streams on any zoom. Lower draws more, smaller streams. Rivers draining fifteen times as much are drawn heavier as major rivers. Found from the elevation alone: hollows in the data are filled so rivers run on to the sea or the sheet edge instead of stopping. It cannot see culverts or canals, and on very flat ground the course is a guess.',
    related: ['showLakes', 'terrainSmoothing', 'weightMode'],
  },
  showLakes: {
    label: 'Lakes',
    units: 'on/off',
    what:
      'For rivers and lakes: outline water surfaces, found as patches where the elevation data is exactly level (a lake surface is stored flat), larger than a fiftieth of a percent of the sheet. Rivers stop at the shore. Large perfectly flat land, such as reclaimed polders, can be mistaken for a lake; turn this off there. The sea is not a lake: set Sea level for that.',
    related: ['riverCatchment', 'oceanLevel'],
  },

  // --- shading ----------------------------------------------------------------------
  toneStyle: {
    label: 'Style',
    units: 'hatching or dots',
    what:
      'How the shading lays down tone. Hatching draws lines, closer together where it is darker. Dots places short marks (a stipple), more of them where it is darker, never closer than the dot spacing. Both read the same darkness and threshold.',
    related: ['toneThreshold', 'hatchSpacing', 'dotSpacing'],
  },
  hatchDirection: {
    label: 'Direction',
    units: 'along contours, down the slope, or a fixed angle',
    what:
      'Straight down (90°): which way the hatching runs. Along contours and down the slope follow the terrain, and their spacing varies smoothly with darkness. A fixed angle draws straight etched-plate rules, in stepped shades (see Tonal levels). Tilted views always hatch with lines of equal distance between the ridge lines, so this does nothing there.',
    related: ['hatchAngle', 'hatchLevels', 'hatchSpacing'],
  },
  hatchAngle: {
    label: 'Hatch angle',
    units: 'degrees',
    what: 'The direction of the rules when hatching at a fixed angle, measured on the paper.',
    related: ['hatchDirection'],
  },
  hatchSpacing: {
    label: 'Hatch spacing',
    units: 'mm',
    what:
      'The closest the hatching lines come, in the deepest shadow. Along contours or down the slope, the spacing then opens smoothly to four times this in the faintest shadow. At a fixed angle it is the spacing of the darkest shade. In tilted views it is the minimum gap a shading tier may have on paper; a tier that would be closer is not drawn, so the shading never fills solid. Set it from the test sheet: the smallest spacing whose lines stay separate with your pen and paper.',
    related: ['hatchLevels', 'toneThreshold', 'hatchDirection'],
  },
  dotSpacing: {
    label: 'Dot spacing',
    units: 'mm',
    what:
      'The closest two dots may be, reached in the deepest shadow; fainter ground gets fewer dots, spread further apart. Set it from the test sheet: below a certain spacing dots merge into a blot.',
    related: ['dotLength', 'toneThreshold'],
  },
  dotLength: {
    label: 'Dot length',
    units: 'mm',
    what:
      'Each dot is drawn as a tiny stroke this long, because a pen that lowers and lifts without moving can skip. Dots are exempt from the short-stroke filter, since they are short on purpose.',
    related: ['dotSpacing', 'minStrokeLength'],
  },
  hatchLevels: {
    label: 'Tonal levels',
    units: 'number of shades',
    what:
      'How many distinct shades the hatching can show. Straight down at a fixed angle, the rules are split into this many interleaved sets, each switching on at a deeper darkness: with 4, a faint shadow gets one rule in four and the deepest gets every rule. In tilted views each level adds lines halfway, then a quarter of the way, between the ridge lines, at deeper darkness each time, and only where they stay at least the hatch spacing apart. Hatching along contours or down the slope varies smoothly instead, and dots vary continuously, so it is not shown for them.',
    related: ['toneThreshold', 'hatchSpacing', 'lineDensity'],
  },
  toneThreshold: {
    label: 'Threshold',
    units: 'darkness, 0 to 1',
    what:
      'The darkness below which nothing is shaded. Darkness is 0 on level ground and on slopes facing the light, rising towards 1 on slopes turned fully away from it. Raise the threshold and only deep shadow gets ink, leaving more white paper; lower it and shading spreads onto gentle slopes. Applies to hatching and dots in every view.',
    related: ['hatchLevels', 'sunAzimuth', 'terrainSmoothing'],
  },

  // --- paper -----------------------------------------------------------------------
  paper: {
    label: 'Size',
    units: 'ISO sheet, orientation',
    what:
      'The sheet the SVG is laid out on, in millimetres. The map on screen is framed to its proportions. Every millimetre setting on this panel is measured on this sheet.',
    related: ['margin'],
  },
  margin: {
    label: 'Margin',
    units: 'mm',
    what:
      'Blank paper kept around every edge. Nothing is drawn in it, so the drawable area is the sheet less twice this in each direction. Text placed at an edge sits inside it.',
    related: ['paper', 'textItems'],
  },
  includeBackground: {
    label: 'Sheet background',
    units: 'on/off, colour',
    what:
      'Puts a filled rectangle of the paper colour behind the drawing in the SVG, so file viewers do not show black lines on a black or transparent page. A plotter ignores fills, but turn it off for a bare plot file if your software tries to draw it.',
    related: ['paperOpacity'],
  },
  paperOpacity: {
    label: 'Paper opacity',
    units: 'percent, preview only',
    what:
      'How opaque the paper is in the preview here. Turn it down to see the lines against the map beneath. The exported SVG is unaffected.',
    related: ['includeBackground'],
  },
  showCompass: {
    label: 'Compass',
    units: 'on/off, corner, radius in mm',
    what:
      'A compass rose drawn as strokes in one corner, on its own layer. It turns with the map so its N points to where north falls on the sheet, and the map is cut away beneath it, since a plotter cannot fill a disc. In a tilted view it is flattened as the ground is (no flatter than about a third, so the N stays readable) and shows the direction you are looking; far ground to the sides of a wide lens lies at other angles.',
    related: ['margin'],
  },
  showQr: {
    label: 'QR code',
    units: 'on/off, corner, side in mm with its quiet zone, pen',
    what:
      'A QR code drawn in one corner that opens this map as it was rendered: the place, the view and every setting, with nothing kept on a server. It is always square on the sheet, never tilted with the view, since a code in perspective will not scan, and the drawing is cleared from under it. The panel shows the code\'s version and module size. A module must be wider than the pen, or the ink fills the gaps and the code will not scan. Long lettering and many layers make the link longer and the code denser; above version 15 it is not drawn, and the panel says what is taking the room. GPX tracks are not in the link.',
    related: ['showCompass', 'letteringGap'],
  },
  markers: {
    label: 'Symbols',
    units: 'a place, a symbol, size in mm, pen',
    what:
      'A symbol drawn at a coordinate: paste "latitude, longitude" (decimal, or degrees, minutes and seconds), add one at the map centre, or click the map. It stands upright on the sheet at the height of the ground there, with the drawing cleared beneath it. Where nearer ground hides the place it is left out unless "always show" is ticked, and the panel says so, as it does for a place that is not on the sheet. The flag and pin stand on the point; the rest are centred on it. The label may use the same variables as Text, with {lat}, {lon} and {ele} meaning this place. Symbols sharing a pen are one layer.',
    related: ['textItems', 'lookDown', 'letteringGap'],
  },
  letteringGap: {
    label: 'Clear space round lettering and symbols',
    units: 'mm of paper between the inks',
    what:
      'How much paper is left between the ink of text or a symbol and the ink of the drawing round it. The drawing is cut along the shapes of the letters and symbols, not round a box, so the lines run up to each letter, dip over the short ones and close in under the tails. The space is measured between the edges of the inks, so it allows for both pens\' widths: a 0.8 mm pen next to a 0.8 mm pen still leaves exactly this much. Raise it for lettering that stands apart from busy ground; 0 lets the lines touch the letters. Text items with "clear" unticked are not cleared at all.',
    related: ['textItems', 'markers'],
  },

  // --- tracks --------------------------------------------------------------------------
  trackFiles: {
    label: 'GPX routes',
    units: 'files, pen, line style',
    what:
      'Routes drawn on the terrain, one pen per file by default. A file\'s sections inherit its colour, width and line style until you change one by hand. Routes ride the same smoothed relief as the ridge lines, so they sit on the ground the lines describe. In the SVG, sections sharing a colour and width are one layer, since that is one pen.',
    related: ['trackMode', 'terrainSmoothing'],
  },
  trackMode: {
    label: 'Behind a ridge',
    units: 'dots, hide, or always show',
    what:
      'What a route does where nearer relief hides it: drawn as dots, left out, or drawn solid anyway. Only ground nearer than the route hides it.',
    related: ['trackFiles', 'occlude'],
  },

  // --- text -------------------------------------------------------------------------------
  textItems: {
    label: 'Text',
    units: 'lines of single-stroke lettering',
    what:
      'Lettering drawn as pen strokes, in a single-stroke (Hershey) font, so a plotter draws each letter once rather than its outline. Each item is placed against one of nine points of the drawable area, or at a spot you click on the sheet (then the anchor says which part of the text sits on it), and nudged by an offset in mm. In a tilted view the lettering is flattened by the look-down angle, as the compass is; its tilt overrides that (90 is flat, and the heading never turns it). Each has a size (the height of a capital letter, in mm), its own pen, and optionally clear paper cut out beneath it. Several lines are written one per line of the box. Items sharing a pen are one layer. Words in braces are filled in from the view that is drawn: {lat} {lon} (add :dms for degrees, minutes, seconds), {elevation} {min} {max} in metres, {altitude} m, {lookdown} {heading} {lens} in degrees, {distance} {width} in km, {scale}, {title} and {date}. One the view has no value for, such as the altitude straight down, is written as a dash.',
    related: ['margin', 'minStrokeLength', 'markers'],
  },

  // --- optimization -----------------------------------------------------------------------
  optimizePasses: {
    label: 'Passes',
    units: 'switches',
    what:
      'Clean-ups applied to the finished lines, in this order. Dedup removes segments drawn twice (contours and hatching produce many). Merge joins strokes whose ends meet, saving a pen lift. Sort reorders the drawing so the pen travels less between strokes, reversing strokes where that helps. Reloop moves where closed loops start so their seams do not line up. Simplify drops points that change the line by less than its tolerance. None of them moves a line by more than its tolerance.',
    related: ['tolerances', 'minStrokeLength'],
  },
  tolerances: {
    label: 'Tolerances',
    units: 'mm: dedup, merge, simplify',
    what:
      'How close counts as the same. Dedup: segments within this of each other are one segment. Merge: stroke ends within this are joined; keep it well under the gaps of dashed line styles (0.8 mm at their smallest), or dashes are joined back into a solid line. Simplify: points the line passes within this of are dropped; keep it under your pen width.',
    related: ['optimizePasses'],
  },
  minStrokeLength: {
    label: 'Short strokes',
    units: 'mm (0 = off), and what to do',
    what:
      'Strokes shorter than this length are dealt with as chosen: left, joined to the nearest stroke end, joined and then dropped if still short, removed, or lengthened to the minimum along their own direction. A pen pools ink each time it lowers, so very short strokes print as blots; the test sheet shows the length where your pen stops blotting. Layers of dots are exempt.',
    related: ['shortJoinDistance', 'hachureMinStroke', 'dotLength'],
  },
  shortJoinDistance: {
    label: 'Join distance',
    units: 'mm (empty = the minimum length)',
    what:
      'The longest bridge a short stroke may be joined across. Joining draws a line where there was a gap; across the sub-millimetre gaps left by thresholds and hidden lines that is invisible.',
    related: ['minStrokeLength'],
  },

  // --- machine --------------------------------------------------------------------------------
  drawSpeed: {
    label: 'Draw speed',
    units: 'mm per second, pen down',
    what:
      'How fast your plotter draws. Used only for the time estimate. Measure it with the test sheet\'s timing blocks rather than trusting the machine\'s rated speed, which ignores acceleration on short strokes.',
    related: ['travelSpeed', 'penLiftTime'],
  },
  travelSpeed: {
    label: 'Travel speed',
    units: 'mm per second, pen up',
    what: 'How fast the pen moves between strokes. Used only for the time estimate; measure it with the test sheet.',
    related: ['drawSpeed', 'penLiftTime'],
  },
  penLiftTime: {
    label: 'Pen lift time',
    units: 'seconds per lift and drop',
    what:
      'The time one pen lift and drop costs. On a sheet of many short strokes it is most of the plot. Used only for the time estimate; measure it with the test sheet.',
    related: ['drawSpeed', 'travelSpeed', 'minStrokeLength'],
  },
  presetId: {
    label: 'Preset',
    units: 'a whole look, in one step',
    what:
      'Sets the algorithms, a pen for each, and the settings that make them work together, for a plotter that holds one pen at a time. Engraving 3D and Topographic 3D also tilt the camera and choose an altitude for a natural lens at the current zoom. Region, paper, text and detail are left alone, and everything can be changed afterwards. The estimates are for A3; the plan under This plot gives the real one.',
    related: ['layerTechniques', 'lookDown', 'penPlan'],
  },
  penPlan: {
    label: 'Pens, in order',
    units: 'one step per pen',
    what:
      'The order to plot the layers in, with a pen swap between steps: light colours before dark and fine pens before broad, with broad pens (0.8 mm and up) last whatever their colour, so a marker never smears the fine work and a slip in a light layer is hidden under the dark ones. Layers sharing a pen are one step. The exported SVG has its layers in this order and the plan in its description; the .txt is the same plan to print. Times use the draw speed, travel speed and lift time below.',
    related: ['drawSpeed', 'minStrokeLength', 'presetId'],
  },
  penProfile: {
    label: 'Pen and paper',
    units: 'saved settings',
    what:
      'A named set of the settings that depend on your pen and paper rather than the map: pen width, the closest line and dot spacings that stay separate, dot length, shortest clean stroke, smallest clean loop, passes for heavier lines, and the three machine timings. Fill them in from a plotted test sheet, save, and apply later. Saved in this browser only. "A3 HP paper" is built in, read off a plotted test sheet, and is what the app starts with.',
    related: ['hatchSpacing', 'dotSpacing', 'minStrokeLength', 'minLoopDiameter', 'drawSpeed'],
  },
  minLoopDiameter: {
    label: 'Smallest loop',
    units: 'mm across, 0 = off',
    what:
      'Closed loops smaller than this are left out. A pen taken round a loop this small fills it with ink: the test sheet\'s circles show the diameter below which they plot as a blot. The summit rings of contours and the smallest streamline curls are the usual ones. A loop is a line that ends where it began; its size is its longer side. Open lines are not touched, and dots are exempt.',
    related: ['minStrokeLength', 'penProfile'],
  },
};

/** Every key the panel may ask about. */
export const PARAM_KEYS = Object.keys(PARAM_INFO);
