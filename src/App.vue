<template>
  <div class='app-container'>
    <div id='map' ref='map'></div>
    <canvas class='absolute height-map' ref='heightMap'></canvas>
    <div id='progress' :style="{opacity: renderProgress ? 1 : 0}">
      {{renderProgress && renderProgress.message}}
    </div>
    <div id="app" class='absolute'> 
      <div class='row control-panel'>
        <a v-if='shouldDraw'
           href="#"
           :class='{draw: true, settings: true, open: settingsOpen}'
           @click.prevent='settingsOpen = !settingsOpen'
           title='Change appearance, export to SVG'>
           {{settingsOpen ? 'Close settings' : 'Customize...'}}
        </a>
        <a href="#" class='draw peaks' :title='mainActionTitle' @click.prevent='onMainActionClick'>{{mainActionText}}</a>
      </div>
      <div class='settings-form' v-if='settingsOpen && shouldDraw'>
        <find-bounds></find-bounds>

        <h3>Terrain</h3>
        <div class='row'>
          <div class='col'>View</div>
          <div class='col c-2'>
            <select v-model='viewMode'>
              <option value='map'>Map (from above)</option>
              <option value='horizon'>Aircraft (perspective)</option>
            </select>
          </div>
        </div>
        <template v-if='isHorizon'>
          <div class='row'><div class='col'></div><div class='col c-2 hint'>Camera stands over the map centre, looking along the map's bearing. Rotate the map to turn it.</div></div>
          <div class='row'>
            <div class='col'>Camera altitude (m)</div>
            <div class='col c-2'>
              <input type='range' min='50' max='15000' step='50' v-model='cameraAltitude'>
              <input type='number' step='10' v-model='cameraAltitude' min='20' max='50000'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Field of view (&deg;)</div>
            <div class='col c-2'>
              <input type='range' min='20' max='120' step='1' v-model='cameraFov'>
              <input type='number' step='1' v-model='cameraFov' min='20' max='120'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Look down (&deg;)</div>
            <div class='col c-2'>
              <input type='range' min='0' max='85' step='1' v-model='cameraPitch'>
              <input type='number' step='1' v-model='cameraPitch' min='0' max='85'>
            </div>
          </div>
          <div class='row'>
            <div class='col'></div>
            <div class='col c-2 hint'>0&deg; looks level, with the horizon across the middle; about 10&deg; puts it near the top. Go higher and steeper to look down on the land, up to nearly straight down at 85&deg;.</div>
          </div>
          <div class='row'>
            <div class='col'>Max distance (km)</div>
            <div class='col c-2'>
              <input type='range' min='5' max='150' step='1' v-model='cameraMaxDistanceKm'>
              <input type='number' step='1' v-model='cameraMaxDistanceKm' min='5' max='150'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Exaggeration</div>
            <div class='col c-2'>
              <input type='range' min='1' max='10' step='0.1' v-model='cameraExaggeration'>
              <input type='number' step='0.1' v-model='cameraExaggeration' min='1' max='10'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Distant detail</div>
            <div class='col c-2'>
              <input type='range' min='0' max='1' step='0.05' v-model='distantDetail'>
              <input type='number' step='0.05' v-model='distantDetail' min='0' max='1'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Depth bands</div>
            <div class='col c-2'>
              <select v-model.number='depthBands'>
                <option :value='1'>1 (one layer)</option>
                <option :value='2'>2 (near, far)</option>
                <option :value='3'>3 (near, mid, far)</option>
              </select>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Skyline</div>
            <div class='col c-2'>
              <input type='checkbox' v-model='showSkyline'>
              <template v-if='showSkyline'>
                <input type='color' v-model='algorithmPens.skyline.color'>
                <input type='number' step='0.05' min='0.1' max='2' v-model.number='algorithmPens.skyline.width'>
                <span class='unit'>mm</span>
              </template>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Smoothing (m)</div>
            <div class='col c-2'>
              <input type='range' min='0' max='60' step='1' v-model='horizonSmoothing'>
              <input type='number' step='1' v-model='horizonSmoothing' min='0' max='60'>
            </div>
          </div>
        </template>
        <div class='row'>
          <div class='col'>Algorithms</div>
          <div class='col c-2 algorithm-list'>
            <div class='algorithm' v-for='a in algorithms' :key='a.id'>
              <label class='algorithm-name'>
                <input type='checkbox' v-model='selectedAlgorithms' :value='a.id'>
                {{a.name}}
              </label>
              <div class='algorithm-pen' v-if='selectedAlgorithms.includes(a.id)'>
                <input type='color' v-model='algorithmPens[a.id].color'>
                <input type='number' step='0.05' min='0.1' max='2'
                       v-model.number='algorithmPens[a.id].width'>
                <span class='unit'>mm</span>
              </div>
            </div>
          </div>
        </div>
        <div class='row' v-if="algorithmDescription"><div class='col'></div><div class='col c-2 hint'>{{algorithmDescription}}</div></div>

        <template v-if="canDrape && !isHorizon">
          <div class='row'>
            <div class='col'>Drape</div>
            <div class='col c-2'>
              <label><input type='checkbox' v-model='drape'> onto the relief</label>
            </div>
          </div>
          <div class='row'><div class='col'></div><div class='col c-2 hint'>Lifts the flat drawings onto the relief and cuts them where it hides them, so they agree with the ridge lines instead of lying over them. Works without ridge lines too: the relief still hides, it just is not drawn.</div></div>
        </template>

        <div class='row'>
          <div class='col'>Elevation data</div>
          <div class='col c-2'>
            <select v-model='demSource'>
              <option v-for='s in demSources' :value='s.id' :key='s.id' :disabled='!s.available'>{{s.name}}</option>
            </select>
          </div>
        </div>
        <lidar-panel></lidar-panel>

        <div class='row'>
          <div class='col'>Detail</div>
          <div class='col c-2'>
            <input type='range' min='200' max='1600' step='50' v-model='detail'>
            <input type='number' step='50' v-model='detail' min='200' max='1600'>
          </div>
        </div>
        <div class='row'><div class='col'></div><div class='col c-2 hint'>How finely the terrain is sampled. Sizes below are in millimetres on the paper, so this changes how much resolves, not how the map looks.</div></div>

        <div class='row' v-if='drawsRows && !isHorizon'>
          <div class='col'>Line count</div>
          <div class='col c-2'>
            <input type='range' min='10' max='200' step='1' v-model='lineDensity'>
            <input type='number' step='1' v-model='lineDensity' min='10' max='200'>
          </div>
        </div>
        <div class='row' v-if='hasRelief && !isHorizon'>
          <div class='col'>Relief height (mm)</div>
          <div class='col c-2'>
            <input type='range' min='2' max='120' step='1' v-model='heightScale'>
            <input type='number' step='1' v-model='heightScale' min='2' max='120'>
          </div>
        </div>
        <div class='row' v-if='drawsRows && !isHorizon'>
          <div class='col'>Smoothing (mm)</div>
          <div class='col c-2'>
            <input type='range' min='0' max='6' step='0.1' v-model='smoothSteps'>
            <input type='number' step='0.1' v-model='smoothSteps' min='0' max='6'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Ocean level</div>
          <div class='col c-2'>
            <input type='range' min='-20' max='500' step='1' v-model='oceanLevel'>
            <input type='number' step='1' v-model='oceanLevel' min='-20' max='500'>
          </div>
        </div>
        <div class='row'><div class='col'></div><div class='col c-2 hint'>Ground at or below this is not drawn by any algorithm, and does not count towards the elevation range. Terrarium carries real bathymetry, so on a coastal sheet this is what stops the seabed being drawn and scaled as if it were land.</div></div>
        <div class='row' v-if='hasRelief && !isHorizon'>
          <div class='col'>Hide what is behind</div>
          <div class='col c-2'><input type='checkbox' v-model='occlude'></div>
        </div>

        <template v-if='isContourFamily'>
          <div class='row'>
            <div class='col'>Interval (m)</div>
            <div class='col c-2'>
              <input type='number' step='10' v-model='contourInterval' placeholder='auto' min='1'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Contours, if auto</div>
            <div class='col c-2'>
              <input type='range' min='5' max='80' step='1' v-model='contourCount'>
              <input type='number' step='1' v-model='contourCount' min='5' max='80'>
            </div>
          </div>
        </template>

        <div class='row' v-if='isLit'>
          <div class='col'>Sun azimuth</div>
          <div class='col c-2'>
            <input type='range' min='0' max='359' step='1' v-model='sunAzimuth'>
            <input type='number' step='1' v-model='sunAzimuth' min='0' max='359'>
          </div>
        </div>
        <div class='row' v-if='isLit && isHorizon'><div class='col'></div><div class='col c-2 hint'>Light at about 225&deg; (behind your left shoulder) suits this view.</div></div>
        <div class='row' v-if='variesWeight'>
          <div class='col'>Heavier lines by</div>
          <div class='col c-2'>
            <select v-model='weightMode'>
              <option value='passes'>drawing them again (one pen)</option>
              <option value='pen'>a wider pen (swap pens per layer)</option>
            </select>
            <input v-if="weightMode === 'passes'" type='number' step='1' min='1' max='6' v-model='weightPasses'>
          </div>
        </div>
        <div class='row' v-if="selectedAlgorithms.includes('tanaka')">
          <div class='col'>Weight classes</div>
          <div class='col c-2'>
            <input type='range' min='1' max='6' step='1' v-model='tanakaClasses'>
            <input type='number' step='1' v-model='tanakaClasses' min='1' max='6'>
          </div>
        </div>

        <div class='row' v-if='isFlowFamily'>
          <div class='col'>Line spacing (mm)</div>
          <div class='col c-2'>
            <input type='range' min='0.8' max='15' step='0.1' v-model='separation'>
            <input type='number' step='0.1' v-model='separation' min='0.8' max='15'>
          </div>
        </div>
        <template v-if="selectedAlgorithms.includes('hachures')">
          <div class='row'>
            <div class='col'>Stroke length (mm)</div>
            <div class='col c-2'>
              <input type='number' step='0.1' min='0.2' max='10' v-model='hachureMinStroke'>
              <input type='number' step='0.1' min='0.4' max='20' v-model='hachureMaxStroke'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Stroke gap (mm)</div>
            <div class='col c-2'>
              <input type='range' min='0.2' max='8' step='0.1' v-model='hachureGap'>
              <input type='number' step='0.1' min='0.2' max='8' v-model='hachureGap'>
            </div>
          </div>
          <div class='row'><div class='col'></div><div class='col c-2 hint'>Short on gentle ground, long on steep, blank where level.</div></div>
        </template>

        <template v-if="selectedAlgorithms.includes('hillshade-hatching')">
          <div class='row'>
            <div class='col'>Style</div>
            <div class='col c-2'>
              <select v-model='toneStyle'>
                <option value='hatch'>Hatching</option>
                <option value='dots'>Dots</option>
              </select>
            </div>
          </div>
          <template v-if="toneStyle === 'hatch'">
            <div class='row'>
              <div class='col'>Direction</div>
              <div class='col c-2'>
                <select v-model='hatchDirection'>
                  <option value='contour'>Along contours</option>
                  <option value='fall'>Down the slope</option>
                  <option value='angle'>Fixed angle</option>
                </select>
              </div>
            </div>
            <div class='row' v-if="hatchDirection === 'angle'">
              <div class='col'>Hatch angle</div>
              <div class='col c-2'>
                <input type='range' min='0' max='179' step='1' v-model='hatchAngle'>
                <input type='number' step='1' v-model='hatchAngle' min='0' max='179'>
              </div>
            </div>
            <div class='row'>
              <div class='col'>Hatch spacing (mm)</div>
              <div class='col c-2'>
                <input type='range' min='0.2' max='4' step='0.1' v-model='hatchSpacing'>
                <input type='number' step='0.1' v-model='hatchSpacing' min='0.2' max='4'>
              </div>
            </div>
          </template>
          <template v-else>
            <div class='row'>
              <div class='col'>Dot spacing (mm)</div>
              <div class='col c-2'>
                <input type='range' min='0.3' max='4' step='0.05' v-model='dotSpacing'>
                <input type='number' step='0.05' v-model='dotSpacing' min='0.3' max='4'>
              </div>
            </div>
            <div class='row'>
              <div class='col'>Dot length (mm)</div>
              <div class='col c-2'>
                <input type='range' min='0.05' max='1' step='0.05' v-model='dotLength'>
                <input type='number' step='0.05' v-model='dotLength' min='0.05' max='1'>
              </div>
            </div>
          </template>
          <div class='row'>
            <div class='col'>Tonal levels</div>
            <div class='col c-2'>
              <input type='range' min='1' max='8' step='1' v-model='hatchLevels'>
              <input type='number' step='1' v-model='hatchLevels' min='1' max='8'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Threshold</div>
            <div class='col c-2'>
              <input type='range' min='0' max='0.5' step='0.01' v-model='toneThreshold'>
              <input type='number' step='0.01' v-model='toneThreshold' min='0' max='0.5'>
            </div>
          </div>
          <div class='row' v-if='!isHorizon'>
            <div class='col'>Terrain smoothing (mm)</div>
            <div class='col c-2'>
              <input type='range' min='0' max='3' step='0.1' v-model='terrainSmoothing'>
              <input type='number' step='0.1' v-model='terrainSmoothing' min='0' max='3'>
            </div>
          </div>
        </template>

        <h3>Paper</h3>
        <div class='row'>
          <div class='col'>Size</div>
          <div class='col c-2'>
            <select v-model='paper'>
              <option v-for='p in papers' :value='p' :key='p'>{{p}}</option>
            </select>
            <select v-model='orientation'>
              <option value='landscape'>landscape</option>
              <option value='portrait'>portrait</option>
            </select>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Margin (mm)</div>
          <div class='col c-2'>
            <input type='range' min='0' max='60' step='1' v-model='margin'>
            <input type='number' step='1' v-model='margin' min='0' max='60'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Sheet background</div>
          <div class='col c-2'>
            <input type='checkbox' v-model='includeBackground'>
            <input type='color' v-model='paperColor' :disabled='!includeBackground'>
            <span class='hint'>keep on to view the file; turn off for a bare plot</span>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Paper opacity</div>
          <div class='col c-2'>
            <input type='range' min='0' max='100' step='1' v-model='paperOpacity'>
            <input type='number' step='1' min='0' max='100' v-model='paperOpacity'>
          </div>
        </div>
        <div class='row'><div class='col'></div><div class='col c-2 hint'>Preview only. Turn it down to see the lines against the map; the exported file is unaffected.</div></div>
        <div class='row'>
          <div class='col'>Terrain pen</div>
          <div class='col c-2'>
            <input type='color' v-model='terrainPenColor'>
            <input type='number' step='0.05' v-model='terrainPenWidth' min='0.05' max='2'>
          </div>
        </div>

        <div class='row' v-if='!isHorizon'>
          <div class='col'>Compass</div>
          <div class='col c-2'>
            <input type='checkbox' v-model='showCompass'>
            <select v-model='compassCorner' :disabled='!showCompass'>
              <option v-for='c in compassCorners' :value='c' :key='c'>{{c}}</option>
            </select>
            <input type='number' step='1' min='4' max='40' v-model='compassRadius' :disabled='!showCompass'>
          </div>
        </div>
        <div class='row' v-if='showCompass && !isHorizon'>
          <div class='col'></div>
          <div class='col c-2 hint'>Drawn as strokes, and turns with the map so north stays north.</div>
        </div>

        <h3>GPX routes</h3>
        <div class='row'>
          <div class='col'>Add files</div>
          <div class='col c-2'><input type='file' accept='.gpx' multiple @change='onGpxChosen'></div>
        </div>
        <template v-for='file in trackFiles'>
          <div class='row' :key='file.id'>
            <div class='col track-name'>
              <a href='#' class='disclosure' @click.prevent='toggleFile(file.id)'>{{expanded[file.id] ? '▾' : '▸'}}</a>
              {{file.name}}
            </div>
            <div class='col c-2'>
              <input type='color' v-model='file.style.color'>
              <input type='number' step='0.05' v-model.number='file.style.width' min='0.05' max='2'>
              <select v-model='file.style.lineStyle'>
                <option v-for='s in lineStyles' :value='s' :key='s'>{{s}}</option>
              </select>
              <a href='#' @click.prevent='removeFile(file.id)'>remove</a>
            </div>
          </div>

          <div class='row section' v-for='section in (expanded[file.id] ? file.sections : [])' :key='section.id'>
            <div class='col track-name section-name'>{{section.name}}</div>
            <div class='col c-2'>
              <input type='color'
                     :value='styleOf(file, section).color'
                     @input='override(section, "color", $event.target.value)'>
              <input type='number' step='0.05' min='0.05' max='2'
                     :value='styleOf(file, section).width'
                     @input='override(section, "width", Number($event.target.value))'>
              <select :value='styleOf(file, section).lineStyle'
                      @change='override(section, "lineStyle", $event.target.value)'>
                <option v-for='s in lineStyles' :value='s' :key='s'>{{s}}</option>
              </select>
              <a href='#' v-if='hasOverride(section)' @click.prevent='resetSection(section)'>reset</a>
            </div>
          </div>
        </template>

        <div class='row' v-if='trackFiles.length'>
          <div class='col'>Behind a ridge</div>
          <div class='col c-2'>
            <select v-model='trackMode'>
              <option value='dotted'>draw as dots</option>
              <option value='hidden'>hide</option>
              <option value='visible'>always show</option>
            </select>
          </div>
        </div>

        <h3>Plot optimization</h3>
        <div class='row'>
          <div class='col'>Passes</div>
          <div class='col c-2 passes'>
            <label><input type='checkbox' v-model='optimizeDedup'> dedup</label>
            <label><input type='checkbox' v-model='optimizeMerge'> merge</label>
            <label><input type='checkbox' v-model='optimizeSort'> sort</label>
            <label><input type='checkbox' v-model='optimizeReloop'> reloop</label>
            <label><input type='checkbox' v-model='optimizeSimplify'> simplify</label>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Tolerances (mm)</div>
          <div class='col c-2'>
            <input type='number' step='0.01' v-model='dedupTolerance' min='0' title='deduplicate'>
            <input type='number' step='0.01' v-model='mergeTolerance' min='0' title='merge'>
            <input type='number' step='0.01' v-model='simplifyTolerance' min='0' title='simplify'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Short strokes</div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0' v-model='minStrokeLength' title='minimum length, mm (0 = off)'>
            <span class='unit'>mm min</span>
            <select v-model='shortStrokeAction' :disabled='!(Number(minStrokeLength) > 0)'>
              <option v-for='a in shortStrokeActions' :value='a.value' :key='a.value'>{{a.name}}</option>
            </select>
          </div>
        </div>
        <div class='row' v-if="Number(minStrokeLength) > 0 && (shortStrokeAction === 'join' || shortStrokeAction === 'join-or-drop')">
          <div class='col'>Join distance (mm)</div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0' v-model='shortJoinDistance' placeholder='same'>
          </div>
        </div>
        <div class='row'><div class='col'></div><div class='col c-2 hint'>0 turns it off; about 1 mm suits a Cricut pen. Layers of dots are exempt.</div></div>

        <div v-if='metrics'>
          <h3>This plot</h3>
          <div class='row'><div class='col'>Estimated time</div><div class='col c-2'>{{metrics.time}}</div></div>
          <div class='row'><div class='col'>Pen down</div><div class='col c-2'>{{metrics.penDown}}</div></div>
          <div class='row'><div class='col'>Pen up</div><div class='col c-2'>{{metrics.penUp}}</div></div>
          <div class='row'><div class='col'>Pen lifts</div><div class='col c-2'>{{metrics.lifts}} over {{metrics.paths}} paths</div></div>
          <div class='row' v-if='metrics.shortStrokes'><div class='col'>Short strokes</div><div class='col c-2'>{{metrics.shortStrokes}}</div></div>
          <div class='row' v-if='metrics.dots'><div class='col'>Dots</div><div class='col c-2'>{{metrics.dots}}</div></div>
          <div class='row' v-if='metrics.saved'><div class='col'>Optimizer</div><div class='col c-2'>{{metrics.saved}}</div></div>
          <div class='row' v-if='sheetPitch > 0'>
            <div class='col'>Tilt</div>
            <div class='col c-2'>
              {{sheetPitch}}&deg; &mdash; drawn in perspective, far ground compressed
              <span v-if='sheetClamped'> (limited, to keep the horizon off the sheet)</span>
            </div>
          </div>
          <div class='row' v-if='renderInfo'>
            <div class='col'>Source</div>
            <div class='col c-2'>zoom {{renderInfo.zoom}}, {{renderInfo.tiles}} tiles, {{renderInfo.field}} samples, {{renderInfo.minElevation}} to {{renderInfo.maxElevation}} m</div>
          </div>
        </div>

        <div v-if='!showLess'>
          <h3>Export</h3>

          <div class='error padded' v-if='error'>
            <h5>Error occurred:</h5>
            <pre>{{error}}</pre>
          </div>

          <div class='row'>
            <a href='#' @click.prevent='doExportToSVG' class='col export'>Plot-ready SVG</a>
            <span class='col c-2'>Layered, in millimetres, one layer per pen.</span>
          </div>
          <div class='row'>
            <a href='#' @click.prevent='doExportToPNG' class='col export'>Preview image (.png)</a>
            <span class='col c-2'>The preview as a raster image.</span>
          </div>
          <div class='row' v-if='vpypeRecipe'>
            <div class='col'>vpype</div>
            <div class='col c-2'><pre class='recipe'>{{vpypeRecipe}}</pre></div>
          </div>

          <h3>About</h3>
          <div>
            <p>
            Topographic line maps built for pen plotting: layered SVG in millimetres,
            GPX routes on their own pens, and several ways of turning terrain into lines.
            </p>
            <p>
            A fork of <a href='https://github.com/anvaka/peak-map' target='_blank'>peak-map</a>
            by <a href='https://twitter.com/anvaka' target='_blank'>@anvaka</a>, whose hidden-line
            ridgeline renderer is still at the heart of it. Elevation comes from
            <a href='https://registry.opendata.aws/terrain-tiles/' target='_blank'>AWS Terrain Tiles</a>,
            so no API key is needed.
            </p>
          </div>
        </div>
        <div class='close-link' :class="{'map-visible': shouldDraw}">
          <a href="#" @click.prevent='showLess = !showLess'>{{showLess ? 'show more' : 'show less'}}</a>
          <a href="#" @click.prevent='settingsOpen = false'>close</a>
        </div>
      </div>

    </div>

    <div class='about-line'>
      <a href='#' @click.prevent='aboutVisible = true'>about website</a>
    </div>

    <about v-if='aboutVisible' @close='aboutVisible = false'></about>

    <editable-label v-if='shouldDraw && bounds && !renderProgress' v-model='mapName' class='map-name' :printable='true' :style='{color: lineColorHex}'></editable-label>
    <div v-if='shouldDraw && bounds && !renderProgress' class='license printable' :style='{color: lineColorHex}'>data <a href='https://www.openstreetmap.org/about/' target="_blank" :style='{color: lineColorHex}'>© OpenStreetMap</a> <a href='https://www.mapbox.com/about/maps/' target="_blank" :style='{color: lineColorHex}'>© Mapbox</a></div>
  </div>
</template>

<script>
import appState from './appState';
import { resolveStyle } from './gpx/trackFiles';
import { LINE_STYLE_IDS } from './core/dash';
import Loading from './components/Loading.vue';
import FindBounds from './components/FindBounds.vue';
import EditableLabel from './components/EditableLabel.vue';
import About from './components/About.vue';
import LidarPanel from './components/LidarPanel.vue';

/** Settings that change the drawing, and so should trigger a re-render. */
const RENDER_INPUTS = [
  'algorithmPens', 'demSource', 'detail', 'drape',
  'lidarEnabled', 'lidarLoaded',
  'lineDensity', 'heightScale', 'smoothSteps', 'oceanLevel', 'occlude',
  'separation', 'contourInterval', 'contourCount', 'sunAzimuth', 'tanakaClasses',
  'hatchAngle', 'hatchSpacing', 'hatchLevels',
  'toneStyle', 'hatchDirection', 'dotSpacing', 'dotLength', 'toneThreshold', 'terrainSmoothing',
  'viewMode', 'cameraAltitude', 'cameraFov', 'cameraPitch', 'cameraMaxDistanceKm',
  'cameraExaggeration', 'distantDetail', 'showSkyline', 'depthBands', 'horizonSmoothing',
  'minStrokeLength', 'shortStrokeAction', 'shortJoinDistance',
  'paper', 'orientation', 'margin', 'terrainPenColor', 'terrainPenWidth',
  'includeBackground', 'paperColor',
  'hachureMinStroke', 'hachureMaxStroke', 'hachureGap',
  'weightMode', 'weightPasses',
  'showCompass', 'compassRadius', 'compassCorner', 'compassColor', 'compassPenWidth',
  'angle',
  'trackMode',
  'optimizeDedup', 'optimizeMerge', 'optimizeSimplify', 'optimizeSort', 'optimizeReloop',
  'dedupTolerance', 'mergeTolerance', 'simplifyTolerance',
];

function download(blob, name) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.URL.revokeObjectURL(url);
}

export default {
  name: 'App',
  data() {
    return appState;
  },
  components: { Loading, About, EditableLabel, FindBounds, LidarPanel },

  mounted() {
    this.onResize = () => { appState.sizeDirty = true; };
    window.addEventListener('resize', this.onResize, true);
    appState.init();

    // Re-render on any setting that changes the drawing. Doing this by list
    // rather than a deep watcher keeps typing in a number field from firing a
    // render per keystroke on unrelated state.
    this.unwatch = RENDER_INPUTS.map((key) =>
      this.$watch(key, () => { if (this.shouldDraw) this.scheduleRender(); })
    );
    // Pen, width and line style live inside each file and its sections, so they
    // need their own deep watch.
    this.unwatch.push(
      this.$watch('trackFiles', () => { if (this.shouldDraw) this.scheduleRender(); }, { deep: true })
    );
    this.unwatch.push(
      this.$watch('algorithmPens', () => { if (this.shouldDraw) this.scheduleRender(); }, { deep: true })
    );
    this.unwatch.push(
      this.$watch('selectedAlgorithms', () => { if (this.shouldDraw) this.scheduleRender(); }, { deep: true })
    );
    // Display-only, so repaint from the last render rather than making a new one.
    // The aiming wedge on the map follows the camera settings immediately; it
    // is cheap, so it is not debounced like a render.
    ['viewMode', 'cameraAltitude', 'cameraFov', 'cameraPitch', 'cameraMaxDistanceKm', 'cameraExaggeration',
     'paper', 'orientation', 'margin'].forEach((key) => {
      this.unwatch.push(this.$watch(key, () => appState.updateWedge && appState.updateWedge()));
    });
    this.unwatch.push(
      this.$watch('paperOpacity', () => appState.redrawPreview && appState.redrawPreview())
    );
  },

  beforeDestroy() {
    window.removeEventListener('resize', this.onResize, true);
    (this.unwatch || []).forEach((stop) => stop());
    clearTimeout(this.renderTimer);
  },

  computed: {
    isHorizon() {
      return this.viewMode === 'horizon';
    },
    lineStyles() {
      return LINE_STYLE_IDS;
    },
    mainActionText() {
      return this.shouldDraw ? 'Show the map' : 'Draw this region';
    },
    mainActionTitle() {
      return this.shouldDraw ? 'Show the original map' : 'Turn this region into lines';
    },
    algorithmDescription() {
      if (this.selectedAlgorithms.length === 0) return '';
      if (this.selectedAlgorithms.length > 1) return 'Multiple algorithms selected. Results may overlap.';
      const found = this.algorithms.find((a) => a.id === this.selectedAlgorithms[0]);
      return found ? found.description : '';
    },
    canDrape() {
      // Draping only moves planar linework; with ridge lines alone it is a
      // switch that does nothing, so it is not offered.
      return this.algorithms.some(
        (a) => a.planar && this.selectedAlgorithms.includes(a.id)
      );
    },
    /** Whether anything on the sheet is drawn as displaced scanlines. */
    drawsRows() {
      return this.selectedAlgorithms.includes('ridgeline');
    },
    /**
     * Whether a relief is being built at all.
     *
     * Draping builds one even when the ridge lines are not drawn — the drapes
     * still ride it and are still cut by it. So the settings that shape the
     * relief have to be reachable then too; hiding them behind the ridge lines
     * left the drape hint promising something the panel gave no way to control.
     *
     * Line count and smoothing stay with the ridge lines, because neither
     * reaches a drape: the drape horizon is marked from every field row rather
     * than the drawn ones, and from raw elevations rather than smoothed strokes.
     */
    hasRelief() {
      return this.drawsRows || this.drape;
    },
    isContourFamily() {
      return this.selectedAlgorithms.some(a => a.indexOf('contours') === 0 || a === 'tanaka');
    },
    isLit() {
      return this.selectedAlgorithms.some(a => a === 'tanaka' || a === 'hillshade-hatching');
    },
    variesWeight() {
      return this.selectedAlgorithms.some(a => a === 'tanaka' || a === 'contours-by-level');
    },
    isFlowFamily() {
      return this.selectedAlgorithms.some(a => a.indexOf('streamlines') === 0 || a === 'hachures');
    },
    lineColorHex() {
      return this.terrainPenColor;
    },
  },

  watch: {
    angle(newValue) {
      if (window.map) window.map.setBearing(Number.parseFloat(newValue));
    },
    shouldDraw() {
      this.error = null;
      this.updateMap();
    },
  },

  methods: {
    onMainActionClick() {
      this.shouldDraw = !this.shouldDraw;
    },

    /** Coalesce a burst of slider movements into one render. */
    scheduleRender() {
      clearTimeout(this.renderTimer);
      this.renderTimer = setTimeout(() => this.updateMap(), 250);
    },

    toggleFile(id) {
      // Vue 2 cannot see a plain key added to an object.
      this.$set(this.expanded, id, !this.expanded[id]);
    },
    styleOf(file, section) {
      return resolveStyle(file, section);
    },
    hasOverride(section) {
      return Object.keys(section.override).length > 0;
    },
    override(section, key, value) {
      this.$set(section.override, key, value);
    },
    resetSection(section) {
      for (const key of Object.keys(section.override)) this.$delete(section.override, key);
    },
    removeFile(id) {
      appState.removeTrackFile(id);
    },
    onGpxChosen(event) {
      const files = Array.from(event.target.files || []);
      if (files.length) appState.addGpxFiles(files);
      // Let the same file be chosen again after it is removed.
      event.target.value = '';
    },

    doExportToSVG() {
      const svg = appState.exportToSVG();
      if (!svg) {
        this.error = 'Nothing has been rendered yet.';
        return;
      }
      download(new Blob([svg], { type: 'image/svg+xml' }), (this.mapName || 'peak-map') + '.svg');
    },

    doExportToPNG() {
      const canvas = this.$refs.heightMap;
      if (!canvas) return;
      canvas.toBlob((blob) => {
        download(blob, (this.mapName || 'peak-map') + '.png');
      }, 'image/png');
    },
  },
};
</script>

<style lang='stylus'>
.hint
  font-size 12px
  opacity 0.75
.passes label
  margin-right 10px
  white-space nowrap
.track-name
  overflow hidden
  text-overflow ellipsis
  white-space nowrap
.recipe
  font-size 11px
  white-space pre-wrap
  overflow-x auto

@import('./variables.styl');

.app-container {
  font-family: 'Avenir', Helvetica, Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

#app {
  width: app-width;
  background: white;
  z-index: 4;
  box-shadow: 0 2px 4px rgba(0,0,0,.2);
}
h3 {
  font-weight: normal;
  margin: 12px 0;
}
.hide-print-message {
  position: absolute;
  right: 8px;
}
.options-container {
  border-top: 1px solid border-color;
  border-bottom: 1px solid border-color;
  background: secondary-background;
  margin: 0 -16px;
  padding: 8px 16px;
}
.options-container-toggle {
  position: absolute;
  height: 24px;
  right: 8px;
  display: block;
  padding: 5px;
  border: 1px solid transparent;
}
.options-container-toggle.is-open {
  background: secondary-background;
  border: 1px solid border-color;
  border-bottom: 0;
}
.height-map {
  position: absolute;
  z-index: 3;
  pointer-events: none;
  opacity: 0;
  transition: opacity 100ms ease-in-out;
  /* No background. Upstream painted a checkerboard here to show where the
     overlay sat, which is opaque and sits between the sheet and the map: with
     the paper turned transparent you saw the checkers rather than the terrain
     the lines were drawn from. */
}
.close-link {
  margin-top: 8px;
  font-size: 10px;
  display: flex;
  justify-content: space-between;
}

.close-link.map-visible {
  display: flex;
  justify-content: space-between;
}

.col {
  align-items: center;
  display: flex;
  flex: 1;
  select {
    margin-right: 8px;
    min-width: 120px;
  }

  input[type="range"] {
    flex: 1;
  }
}
.col.c-2 {
  flex: 2
  margin-left: 4px;
}
// The algorithm picker is a stack, not a row: `.col` is a flex row, which would
// otherwise lay every algorithm out side by side and clip all of their names.
.col.algorithm-list {
  flex-direction: column;
  align-items: stretch;
}
.algorithm {
  margin-bottom: 6px;
}
.algorithm-name {
  display: flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  input {
    margin: 0;
  }
}
.algorithm-pen {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 2px 0 0 22px;
  input[type='color'] {
    width: 34px;
    height: 22px;
    padding: 0;
    min-width: 0;
  }
  input[type='number'] {
    width: 64px;
    min-width: 0;
  }
  .unit {
    opacity: 0.7;
  }
}
.col.export {
  margin-right: 4px;
  align-items: stretch;
}

.row {
  margin-top: 4px;
  display: flex;
  flex-direction: row;
  min-height: 32px;
}

.colors {
    display: flex;
    flex-direction: row;

  .color-container {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 64px;
  }
  .color-label {
    font-size: 12px;
  }
}

.control-panel {
  height: 42px;
  margin: 0;
  justify-items: stretch;
  a {
    border-top: 2px solid transparent;
    display: flex;
    align-items: center;
    border-bottom: 1px solid border-color;
  }
  
  a.settings {
    border-right: 1px solid border-color;
    padding: 0 16px;
    &:hover {
      color: primary-action-color;
    }
  }
  a.settings.open {
    box-shadow: 0 -3px 4px rgba(0,0,0,0.2);
    border-top: 2px solid highlight-color;
    border-bottom: none;
  }
  .draw {
    flex: 1;
    justify-content: center;
  }
}

.settings-form {
  position: relative;
  padding: 24px 16px 8px 16px;
  overflow-y: auto;
  border-right: 1px solid border-color;
  max-height: calc(100vh - 134px);
  h3 {
    margin: 8px 0 0 0;
    text-align: right;
  }

  input[type='number'] {
    max-width: 42px;
  }
}

.mapboxgl-ctrl-top-right .mapboxgl-ctrl {
  margin: 0;
}
.app-container .mapboxgl-ctrl-geocoder{
  box-shadow: 0 2px 4px rgba(0,0,0,.2)
}

.mapboxgl-ctrl-geocoder input[type='text'] {
  font-family: 'Avenir', Helvetica, Arial, sans-serif;
  height: 42px;
}

.preview-actions {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  font-size: 14px;
  align-items: center;
  display: flex;
  background-color: secondary-background;
  border: 1px solid border-color;
  margin: 8px -16px;

  .popup-help {
    text-align: center;
  }
}

.padded {
  padding: 12px;
}

.block {
  margin-top: 12px;
  padding-top: 10px;
  display: flex;
  flex-direction: column;
}
a {
  color: primary-action-color;
  text-decoration: none;
}
.error pre {
  overflow-x: auto;
}

.loading-container {
  display: flex;
  align-items: center;
  justify-content: left;
  font-size: 14px;
  margin: 4px 0;
  svg {
    margin-right: 12px;
    margin-left: 12px;
  }
}
.about-line {
  position: fixed

  bottom: 8px;
  left: 50%;
  transform: translateX(-50%);
  font-size: 14px;
  a {
    background: rgba(255, 255, 255, 0.58)
    padding: 0 4px;
  }
}
.title {
  font-size: 18px;
}
.row {
  display: flex;
  flex-direction: row;
}
.center {
  justify-content: center;
}
.col {
  flex: 1;
}

#progress {
  transition: opacity .2s ease-in-out;
  animation: blink 4.5s ease-in-out infinite alternate;
  position: absolute;
  top: 41px;
  left: 0;
  width: app-width - 1px;
  z-index: 20;
  font-size: 12px;
  color: white;
  opacity: 0;
  text-align: center;
  background: rgb(255, 64, 129, 0.08);
  box-shadow: -1px 1px 4px rgba(134, 132, 132, 0.8)
  user-select: none;
}

@keyframes blink {
    0% { background: rgba(255, 64, 129, 0.88);  }
    33% { background: rgba(255, 64, 247, 0.88);  }
    66% { background: rgba(64, 191, 255, 0.88);  }
    100% { background: rgba(255, 64, 129, 0.88); }
}
.peaks {
  border-right: 1px solid border-color;
}

.map-name {
  position: fixed;
  right: 32px;
  bottom: 54px;
  font-size: 24px;
  color: #434343;
  z-index: 3;
  min-height: 46px;
  input {
    font-size: 24px;
    outline: none;
  }
}
.license {
  z-index: 3;
  text-align: right;
  position: fixed;
  font-family: labels-font;
  right: 32px;
  bottom: 32px;
  font-size: 12px;
  padding-right: 8px;
  a {
    text-decoration: none;
    display: inline-block;
    color: primary-text;
  }
}


@media (max-width: small-screen) {
  #app {
    width: 100%;
  }
  #progress {
    width: 100%;
  }

  .mapboxgl-ctrl-geocoder {
    display: none;
  }

  .title {
    font-size: 16px;
  }
  .map-name  {
    right: 8px;
    bottom: 24px;
  }
  .license  {
    right: 8px;
    bottom: 8px;
  }
}

.settings-form .row.section { opacity: 0.9; }
.settings-form .section-name { padding-left: 1.5em; font-size: 0.9em; }
.settings-form .disclosure { text-decoration: none; margin-right: 0.4em; }
</style>
