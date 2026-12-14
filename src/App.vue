<template>
  <div class='app-container' :class='{docked: settingsDocked}'>
    <div id='map' ref='map'></div>
    <canvas class='absolute height-map' ref='heightMap'></canvas>
    <div v-if='shouldDraw && previewDraft' class='draft-badge'>draft</div>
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

        <h3>Preset</h3>
        <div class='row'>
          <div class='col'>Start from<param-info k='presetId'></param-info></div>
          <div class='col c-2'>
            <select :value='presetId' @change='onPresetChosen($event.target.value)'>
              <option value=''>(your own settings)</option>
              <option v-for='p in presets' :value='p.id' :key='p.id'>{{p.name}}</option>
            </select>
          </div>
        </div>
        <div class='row' v-if='currentPreset'>
          <div class='col'></div>
          <div class='col c-2 hint'>{{currentPreset.description}} {{currentPreset.estimate}}. Change anything after; the plot always goes light pens first.</div>
        </div>

        <h3>View</h3>
        <div class='row'>
          <div class='col'>Look down (&deg;)<param-info k='lookDown'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='1' max='90' step='0.5' v-model.number='lookDown'>
            <input type='number' step='0.5' v-model.number='lookDown' min='1' max='90'>
          </div>
        </div>
        <div class='row' v-if='!isHorizon'>
          <div class='col'></div>
          <div class='col c-2 hint'>Straight down: the sheet is a map. Lower this, or tilt the map (right-drag, or two fingers), to look across the land as from an aircraft.</div>
        </div>
        <template v-if='isHorizon'>
          <div class='row'>
            <div class='col'>Camera altitude (m)<param-info k='cameraAltitude'></param-info></div>
            <div class='col c-2'>
              <label><input type='checkbox' :checked='cameraAuto' @change='setCameraAuto($event.target.checked)'> match the zoom</label>
            </div>
          </div>
          <div class='row' v-if='!cameraAuto'>
            <div class='col'></div>
            <div class='col c-2'>
              <input type='range' min='0' max='1000' step='1' v-model.number='altitudeSlider'>
              <input type='number' class='wide-number' step='100' v-model.number='cameraAltitude' min='50' max='200000'>
            </div>
          </div>
          <div class='row' v-if='cameraInfo'>
            <div class='col'></div>
            <div class='col c-2 hint'>
              {{Math.round(cameraInfo.altitude)}} m up, aimed at the map centre, {{cameraInfo.distanceKm.toFixed(1)}} km away, through a {{cameraInfo.fov.toFixed(1)}}&deg; lens, framing {{cameraInfo.frameKm.toFixed(1)}} km there.
              <strong v-if='cameraInfo.fovClamped'>{{cameraInfo.fov >= 100 ? 'Too low for this framing: the sheet shows less than the map. Climb, or zoom the map in.' : 'So high the lens is as long as it goes: the sheet shows more than the map. Descend, or zoom out.'}}</strong>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Exaggeration<param-info k='cameraExaggeration'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='1' max='10' step='0.1' v-model='cameraExaggeration'>
              <input type='number' step='0.1' v-model='cameraExaggeration' min='1' max='10'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Max distance (km)<param-info k='cameraMaxDistanceKm'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0' max='1000' step='1' v-model.number='maxDistanceSlider'>
              <input type='number' class='wide-number' step='10' v-model='cameraMaxDistanceKm' min='5' max='3000'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Earth curvature (%)<param-info k='cameraCurvature'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0' max='100' step='5' v-model.number='cameraCurvature'>
              <input type='number' step='5' v-model.number='cameraCurvature' min='0' max='100'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Distant detail<param-info k='distantDetail'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0' max='1' step='0.05' v-model='distantDetail'>
              <input type='number' step='0.05' v-model='distantDetail' min='0' max='1'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Depth bands<param-info k='depthBands'></param-info></div>
            <div class='col c-2'>
              <select v-model.number='depthBands'>
                <option :value='1'>1 (one layer)</option>
                <option :value='2'>2 (near, far)</option>
                <option :value='3'>3 (near, mid, far)</option>
              </select>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Skyline<param-info k='showSkyline'></param-info></div>
            <div class='col c-2'>
              <input type='checkbox' v-model='showSkyline'>
              <template v-if='showSkyline'>
                <input type='color' v-model='skylinePen.color'>
                <input type='number' step='0.05' min='0.1' max='2' v-model.number='skylinePen.width'>
                <span class='unit'>mm</span>
              </template>
            </div>
          </div>
        </template>

        <h3>Terrain</h3>
        <div class='row'>
          <div class='col'>Algorithms<param-info k='layerTechniques'></param-info></div>
          <div class='col c-2 algorithm-list'>
            <div class='algorithm' v-for='a in algorithms' :key='a.id'>
              <label class='algorithm-name'>
                <input type='checkbox' :checked='techniques.includes(a.id)' @change='toggleTechnique(a.id, $event.target.checked)'>
                {{a.name}}
              </label>
              <div class='algorithm-pen' v-if='techniques.includes(a.id)'>
                <input type='color' v-model='techniquePen(a.id).color'>
                <input type='number' step='0.05' min='0.1' max='2'
                       v-model.number='techniquePen(a.id).width'>
                <span class='unit'>mm</span>
              </div>
            </div>
          </div>
        </div>
        <div class='row' v-if="algorithmDescription"><div class='col'></div><div class='col c-2 hint'>{{algorithmDescription}}</div></div>

        <template v-if="canDrape && !isHorizon">
          <div class='row'>
            <div class='col'>Drape<param-info k='drape'></param-info></div>
            <div class='col c-2'>
              <label><input type='checkbox' v-model='drape'> onto the relief</label>
            </div>
          </div>
          </template>

        <div class='row'>
          <div class='col'>Elevation data<param-info k='demSource'></param-info></div>
          <div class='col c-2'>
            <select v-model='demSource'>
              <option v-for='s in demSources' :value='s.id' :key='s.id' :disabled='!s.available'>{{s.name}}</option>
            </select>
          </div>
        </div>

        <div class='row'>
          <div class='col'>Detail<param-info k='detail'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='200' max='1600' step='50' v-model='detail'>
            <input type='number' step='50' v-model='detail' min='200' max='1600'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Terrain smoothing (mm)<param-info k='terrainSmoothing'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0' max='3' step='0.1' v-model='terrainSmoothing'>
            <input type='number' step='0.1' v-model='terrainSmoothing' min='0' max='3'>
          </div>
        </div>

        <div class='row' v-if='showsLineCount'>
          <div class='col'>Line count<param-info k='lineDensity'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='10' max='200' step='1' v-model='lineDensity'>
            <input type='number' step='1' v-model='lineDensity' min='10' max='200'>
          </div>
        </div>
        <div class='row' v-if='showsLineCount'>
          <div class='col'>Line distance (mm)<param-info k='ridgeSpacing'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0.2' v-model='ridgeSpacing' placeholder='use the count'>
            <span class='hint' v-if='ridgeSpacingLines'>&nbsp;about {{ridgeSpacingLines}} lines</span>
          </div>
        </div>
        <div class='row' v-if='showsReliefHeight'>
          <div class='col'>Relief height (mm)<param-info k='heightScale'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='2' max='120' step='1' v-model='heightScale'>
            <input type='number' step='1' v-model='heightScale' min='2' max='120'>
          </div>
        </div>
        <div class='row' v-if='showsReliefHeight && isHorizon'>
          <div class='col'></div>
          <div class='col c-2 hint'>At {{lookDown}}&deg; the camera keeps {{Math.round(reliefShare * 100)}}% of it; the rest of the relief is perspective.</div>
        </div>
        <div class='row'>
          <div class='col'>Ocean level<param-info k='oceanLevel'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='-20' max='500' step='1' v-model='oceanLevel'>
            <input type='number' step='1' v-model='oceanLevel' min='-20' max='500'>
          </div>
        </div>
        <div class='row' v-if='hasRelief && !isHorizon'>
          <div class='col'>Hide what is behind<param-info k='occlude'></param-info></div>
          <div class='col c-2'><input type='checkbox' v-model='occlude'></div>
        </div>

        <template v-if='isContourFamily'>
          <div class='row'>
            <div class='col'>Interval (m)<param-info k='contourInterval'></param-info></div>
            <div class='col c-2'>
              <input type='number' step='10' v-model='contourInterval' placeholder='auto' min='1'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Contours, if auto<param-info k='contourCount'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='5' max='80' step='1' v-model='contourCount'>
              <input type='number' step='1' v-model='contourCount' min='5' max='80'>
            </div>
          </div>
        </template>

        <div class='row' v-if='isLit'>
          <div class='col'>Light<param-info k='sunFollowsView'></param-info></div>
          <div class='col c-2'><label><input type='checkbox' v-model='sunFollowsView'> follows the view</label></div>
        </div>
        <div class='row' v-if='isLit && sunFollowsView'><div class='col'></div><div class='col c-2 hint'>From {{lightDescription}}.</div></div>
        <div class='row' v-if='isLit && !sunFollowsView'>
          <div class='col'>Sun bearing<param-info k='sunAzimuth'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0' max='359' step='1' v-model='sunAzimuth'>
            <input type='number' step='1' v-model='sunAzimuth' min='0' max='359'>
          </div>
        </div>
        <div class='row' v-if='variesWeight'>
          <div class='col'>Heavier lines by<param-info k='weightMode'></param-info></div>
          <div class='col c-2'>
            <select v-model='weightMode'>
              <option value='passes'>drawing them again (one pen)</option>
              <option value='pen'>a wider pen (swap pens per layer)</option>
            </select>
            <input v-if="weightMode === 'passes'" type='number' step='1' min='1' max='6' v-model='weightPasses'>
            <input v-if="weightMode === 'passes'" type='number' step='0.05' min='0' v-model='passOffset' title='how far apart the passes are drawn, mm (0 = on top of each other)'>
          </div>
        </div>
        <div class='row' v-if="techniques.includes('tanaka')">
          <div class='col'>Weight classes<param-info k='tanakaClasses'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='1' max='6' step='1' v-model='tanakaClasses'>
            <input type='number' step='1' v-model='tanakaClasses' min='1' max='6'>
          </div>
        </div>

        <div class='row' v-if='isFlowFamily'>
          <div class='col'>Line spacing (mm)<param-info k='separation'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0.8' max='15' step='0.1' v-model='separation'>
            <input type='number' step='0.1' v-model='separation' min='0.8' max='15'>
          </div>
        </div>
        <template v-if="techniques.includes('hachures')">
          <div class='row'>
            <div class='col'>Stroke length (mm)<param-info k='hachureMinStroke'></param-info></div>
            <div class='col c-2'>
              <input type='number' step='0.1' min='0.2' max='10' v-model='hachureMinStroke'>
              <input type='number' step='0.1' min='0.4' max='20' v-model='hachureMaxStroke'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Stroke gap (mm)<param-info k='hachureGap'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0.2' max='8' step='0.1' v-model='hachureGap'>
              <input type='number' step='0.1' min='0.2' max='8' v-model='hachureGap'>
            </div>
          </div>
          </template>

        <template v-if="techniques.includes('hachures-lehmann')">
          <div class='row'>
            <div class='col'>Hachure spacing (mm)<param-info k='hachureSpacing'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0.5' max='4' step='0.1' v-model='hachureSpacing'>
              <input type='number' step='0.1' min='0.5' max='4' v-model='hachureSpacing'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Band interval (m)<param-info k='bandInterval'></param-info></div>
            <div class='col c-2'>
              <input type='number' step='5' min='5' v-model='bandInterval' placeholder='auto'>
            </div>
          </div>
        </template>

        <template v-if="techniques.includes('drainage')">
          <div class='row'>
            <div class='col'>Rivers from (% of sheet)<param-info k='riverCatchment'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0.01' max='2' step='0.01' v-model='riverCatchment'>
              <input type='number' class='wide-number' step='0.01' min='0.005' max='5' v-model='riverCatchment'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Lakes<param-info k='showLakes'></param-info></div>
            <div class='col c-2'><label><input type='checkbox' v-model='showLakes'> outline level water</label></div>
          </div>
        </template>

        <template v-if="techniques.includes('hillshade-hatching')">
          <div class='row'>
            <div class='col'>Style<param-info k='toneStyle'></param-info></div>
            <div class='col c-2'>
              <select v-model='toneStyle'>
                <option value='hatch'>Hatching</option>
                <option value='dots'>Dots</option>
              </select>
            </div>
          </div>
          <template v-if="toneStyle === 'hatch'">
            <div class='row' v-if='!isHorizon'>
              <div class='col'>Direction<param-info k='hatchDirection'></param-info></div>
              <div class='col c-2'>
                <select v-model='hatchDirection'>
                  <option value='contour'>Along contours</option>
                  <option value='fall'>Down the slope</option>
                  <option value='angle'>Fixed angle</option>
                </select>
              </div>
            </div>
            <div class='row' v-if="hatchDirection === 'angle' && !isHorizon">
              <div class='col'>Hatch angle<param-info k='hatchAngle'></param-info></div>
              <div class='col c-2'>
                <input type='range' min='0' max='179' step='1' v-model='hatchAngle'>
                <input type='number' step='1' v-model='hatchAngle' min='0' max='179'>
              </div>
            </div>
            <div class='row'>
              <div class='col'>Hatch spacing (mm)<param-info k='hatchSpacing'></param-info></div>
              <div class='col c-2'>
                <input type='range' min='0.2' max='4' step='0.1' v-model='hatchSpacing'>
                <input type='number' step='0.1' v-model='hatchSpacing' min='0.2' max='4'>
              </div>
            </div>
          </template>
          <template v-else>
            <div class='row'>
              <div class='col'>Dot spacing (mm)<param-info k='dotSpacing'></param-info></div>
              <div class='col c-2'>
                <input type='range' min='0.3' max='4' step='0.05' v-model='dotSpacing'>
                <input type='number' step='0.05' v-model='dotSpacing' min='0.3' max='4'>
              </div>
            </div>
            <div class='row'>
              <div class='col'>Dot length (mm)<param-info k='dotLength'></param-info></div>
              <div class='col c-2'>
                <input type='range' min='0.05' max='1' step='0.05' v-model='dotLength'>
                <input type='number' step='0.05' v-model='dotLength' min='0.05' max='1'>
              </div>
            </div>
          </template>
          <div class='row' v-if='usesTonalLevels'>
            <div class='col'>Tonal levels<param-info k='hatchLevels'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='1' max='8' step='1' v-model='hatchLevels'>
              <input type='number' step='1' v-model='hatchLevels' min='1' max='8'>
            </div>
          </div>
          <div class='row'>
            <div class='col'>Threshold<param-info k='toneThreshold'></param-info></div>
            <div class='col c-2'>
              <input type='range' min='0' max='0.5' step='0.01' v-model='toneThreshold'>
              <input type='number' step='0.01' v-model='toneThreshold' min='0' max='0.5'>
            </div>
          </div>
        </template>

        <h3>Paper</h3>
        <div class='row'>
          <div class='col'>Size<param-info k='paper'></param-info></div>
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
          <div class='col'>Margin (mm)<param-info k='margin'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0' max='60' step='1' v-model='margin'>
            <input type='number' step='1' v-model='margin' min='0' max='60'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Sheet background<param-info k='includeBackground'></param-info></div>
          <div class='col c-2'>
            <input type='checkbox' v-model='includeBackground'>
            <input type='color' v-model='paperColor' :disabled='!includeBackground'>
            <span class='hint'>keep on to view the file; turn off for a bare plot</span>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Paper opacity<param-info k='paperOpacity'></param-info></div>
          <div class='col c-2'>
            <input type='range' min='0' max='100' step='1' v-model='paperOpacity'>
            <input type='number' step='1' min='0' max='100' v-model='paperOpacity'>
          </div>
        </div>

        <div class='row'>
          <div class='col'>Compass<param-info k='showCompass'></param-info></div>
          <div class='col c-2'>
            <input type='checkbox' v-model='showCompass'>
            <select v-model='compassCorner' :disabled='!showCompass'>
              <option v-for='c in compassCorners' :value='c' :key='c'>{{c}}</option>
            </select>
            <input type='number' step='1' min='4' max='40' v-model='compassRadius' :disabled='!showCompass'>
          </div>
        </div>

        <h3>GPX routes</h3>
        <div class='row'>
          <div class='col'>Add files<param-info k='trackFiles'></param-info></div>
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
          <div class='col'>Behind a ridge<param-info k='trackMode'></param-info></div>
          <div class='col c-2'>
            <select v-model='trackMode'>
              <option value='dotted'>draw as dots</option>
              <option value='hidden'>hide</option>
              <option value='visible'>always show</option>
            </select>
          </div>
        </div>

        <h3>Text</h3>
        <div class='row'>
          <div class='col'>Lettering<param-info k='textItems'></param-info></div>
          <div class='col c-2'>
            <a href='#' @click.prevent='addText(true)'>add title</a>&nbsp;&nbsp;
            <a href='#' @click.prevent='addText(false)'>add text</a>&nbsp;&nbsp;
            <a href='#' @click.prevent='addTextOnSheet()'>add on the sheet</a>
          </div>
        </div>
        <div class='text-item' v-for='item in textItems' :key='item.id'>
          <textarea v-model='item.text' rows='2' placeholder='Text; a new line for each line'></textarea>
          <div class='text-controls'>
            <select v-model='item.font' title='font'>
              <option v-for='f in textFonts' :value='f.id' :key='f.id'>{{f.name}}</option>
            </select>
            <label title='height of a capital letter, mm'>size <input type='number' step='0.5' min='1' max='60' v-model.number='item.size'></label>
            <select v-model='item.anchor' :title="item.at ? 'which part of the text sits on the spot you placed it' : 'where on the sheet'">
              <option v-for='a in textAnchors' :value='a' :key='a'>{{a}}</option>
            </select>
          </div>
          <div class='text-controls'>
            <label title='nudge right, mm'>x <input type='number' step='1' v-model.number='item.dx'></label>
            <label title='nudge down, mm'>y <input type='number' step='1' v-model.number='item.dy'></label>
            <label title='degrees clockwise'>turn <input type='number' step='5' v-model.number='item.rotation'></label>
            <label title='look-down angle this text is drawn at, degrees. Empty follows the view, like the compass; 90 is flat, as printed on the page'>tilt <input type='number' step='5' min='0' max='90' placeholder='view' v-model.number='item.perspective'></label>
            <input type='color' v-model='item.color' title='pen colour'>
            <input type='number' step='0.05' min='0.05' max='2' v-model.number='item.width' title='pen width, mm'>
            <label title='clear the drawing under the text'><input type='checkbox' v-model='item.clear'> clear</label>
            <a href='#' @click.prevent='removeText(item.id)'>remove</a>
          </div>
          <div class='text-controls'>
            <a href='#' @click.prevent='pickText(item.id)'>{{picking === 'text-' + item.id ? 'now click the sheet (cancel)' : item.at ? 'move on the sheet' : 'place on the sheet'}}</a>
            <span v-if='item.at' class='text-spot' title='from the top-left of the drawable area, mm'>at {{item.at.x}}, {{item.at.y}} mm</span>
            <a href='#' v-if='item.at' @click.prevent='unplaceText(item)'>unplace</a>
          </div>
          <div class='text-controls'>
            <select class='variables' title='add a value from the view that is drawn' @change='insertVariable(item, $event)'>
              <option value=''>insert variable…</option>
              <option v-for='v in variables' :value='v.name' :key='v.name' :title='v.hint'>{{'{' + v.name + '}'}} — {{v.hint}}</option>
            </select>
          </div>
        </div>

        <h3>Symbols</h3>
        <div class='row'>
          <div class='col'>At a place<param-info k='markers'></param-info></div>
          <div class='col c-2'>
            <a href='#' @click.prevent='addMarker()'>add at map centre</a>&nbsp;&nbsp;
            <a href='#' @click.prevent="pickMarker('new')">{{picking === 'new' ? 'now click the map (cancel)' : 'click on the map'}}</a>
          </div>
        </div>
        <div class='text-item' v-for='m in markers' :key="'marker-' + m.id">
          <div class='text-controls'>
            <input type='text' class='coordinates' v-model='m.coords' placeholder='40.3217, -7.6128' title='latitude, longitude'>
            <a href='#' @click.prevent='pickMarker(m.id)'>{{picking === m.id ? 'now click the map (cancel)' : 'move'}}</a>
            <a href='#' @click.prevent='removeMarker(m.id)'>remove</a>
          </div>
          <div class='text-controls'>
            <select v-model='m.symbol' title='symbol'>
              <option v-for='s in symbols' :value='s.id' :key='s.id'>{{s.name}}</option>
            </select>
            <label title='millimetres'>size <input type='number' step='0.5' min='1' max='40' v-model.number='m.size'></label>
            <input type='color' v-model='m.color' title='pen colour'>
            <input type='number' step='0.05' min='0.05' max='2' v-model.number='m.width' title='pen width, mm'>
          </div>
          <div class='text-controls'>
            <input type='text' class='marker-label' v-model='m.label' placeholder='label, e.g. Torre {ele} m'>
            <label title='draw it even where nearer ground hides the place'><input type='checkbox' v-model='m.alwaysShow'> always show</label>
          </div>
          <div class='warning' v-if='markerHint(m)'>{{markerHint(m)}}</div>
        </div>

        <h3>Plot optimization</h3>
        <div class='row'>
          <div class='col'>Passes<param-info k='optimizePasses'></param-info></div>
          <div class='col c-2 passes'>
            <label><input type='checkbox' v-model='optimizeDedup'> dedup</label>
            <label><input type='checkbox' v-model='optimizeMerge'> merge</label>
            <label><input type='checkbox' v-model='optimizeSort'> sort</label>
            <label><input type='checkbox' v-model='optimizeReloop'> reloop</label>
            <label><input type='checkbox' v-model='optimizeSimplify'> simplify</label>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Tolerances (mm)<param-info k='tolerances'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='0.01' v-model='dedupTolerance' min='0' title='deduplicate'>
            <input type='number' step='0.01' v-model='mergeTolerance' min='0' title='merge'>
            <input type='number' step='0.01' v-model='simplifyTolerance' min='0' title='simplify'>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Short strokes<param-info k='minStrokeLength'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0' v-model='minStrokeLength' title='minimum length, mm (0 = off)'>
            <span class='unit'>mm min</span>
            <select v-model='shortStrokeAction' :disabled='!(Number(minStrokeLength) > 0)'>
              <option v-for='a in shortStrokeActions' :value='a.value' :key='a.value'>{{a.name}}</option>
            </select>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Smallest loop (mm)<param-info k='minLoopDiameter'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0' v-model='minLoopDiameter' title='smallest closed loop, mm (0 = off)'>
          </div>
        </div>
        <div class='row' v-if="Number(minStrokeLength) > 0 && (shortStrokeAction === 'join' || shortStrokeAction === 'join-or-drop')">
          <div class='col'>Join distance (mm)<param-info k='shortJoinDistance'></param-info></div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0' v-model='shortJoinDistance' placeholder='same'>
          </div>
        </div>

        <h3>Pen and paper</h3>
        <div class='row'>
          <div class='col'>Test sheet</div>
          <div class='col c-2'>
            <a href='#' @click.prevent='doExportTestSheet'>download A4 test sheet (.svg)</a>
          </div>
        </div>
        <div class='row'><div class='col'></div><div class='col c-2 hint'>Plot it with the pen and paper you mean to use. Read off the finest spacings and shortest stroke that come out clean, set them below, and time its three blocks.</div></div>
        <div class='row'>
          <div class='col'>Measured (s)</div>
          <div class='col c-2'>
            <input type='number' step='0.1' min='0' v-model='timingT1' placeholder='T1' title='T1, drawing'>
            <input type='number' step='0.1' min='0' v-model='timingT2' placeholder='T2' title='T2, travel'>
            <input type='number' step='0.1' min='0' v-model='timingT3' placeholder='T3' title='T3, lifts'>
            <a href='#' @click.prevent='fitTiming'>fit</a>
          </div>
        </div>
        <div class='row' v-if='timingFit'>
          <div class='col'></div>
          <div class='col c-2 hint'>
            <template v-if='timingFit.error'>{{timingFit.error}}</template>
            <template v-else>
              draws {{timingFit.drawSpeed.toFixed(1)}} mm/s, travels {{timingFit.travelSpeed.toFixed(1)}} mm/s, {{timingFit.penLiftTime.toFixed(2)}} s a lift.
              <a href='#' @click.prevent='useTiming'>use these</a>
            </template>
          </div>
        </div>
        <div class='row'>
          <div class='col'>Draw speed (mm/s)<param-info k='drawSpeed'></param-info></div>
          <div class='col c-2'><input type='number' step='1' min='1' v-model='drawSpeed'></div>
        </div>
        <div class='row'>
          <div class='col'>Travel speed (mm/s)<param-info k='travelSpeed'></param-info></div>
          <div class='col c-2'><input type='number' step='1' min='1' v-model='travelSpeed'></div>
        </div>
        <div class='row'>
          <div class='col'>Pen lift time (s)<param-info k='penLiftTime'></param-info></div>
          <div class='col c-2'><input type='number' step='0.01' min='0' v-model='penLiftTime'></div>
        </div>
        <div class='row'>
          <div class='col'>Profiles<param-info k='penProfile'></param-info></div>
          <div class='col c-2'>
            <input type='text' class='profile-name' v-model='penProfileName' placeholder='e.g. 0.4 fineliner, cartridge'>
            <a href='#' @click.prevent='saveProfile'>save</a>
          </div>
        </div>
        <div class='row' v-for='p in allProfiles' :key='p.name'>
          <div class='col track-name'>{{p.name}}</div>
          <div class='col c-2'>
            <a href='#' @click.prevent='applyProfile(p)'>apply</a>&nbsp;&nbsp;
            <a href='#' v-if='!p.builtin' @click.prevent='deleteProfile(p)'>delete</a>
            <span class='hint' v-if='p.builtin'>built in&nbsp;</span>
            <span class='hint'>&nbsp;<template v-if='p.values.penWidth'>pen {{p.values.penWidth}} mm, </template>lines {{p.values.hatchSpacing}}, dots {{p.values.dotSpacing}}, loops {{p.values.minLoopDiameter}}, strokes {{p.values.minStrokeLength}}</span>
          </div>
        </div>

        <div v-if='metrics'>
          <h3>This plot</h3>
          <div class='row'><div class='col'>Estimated time<param-info k='drawSpeed'></param-info></div><div class='col c-2'>{{metrics.time}}</div></div>
          <div class='row'><div class='col'>Pen down</div><div class='col c-2'>{{metrics.penDown}}</div></div>
          <div class='row'><div class='col'>Pen up</div><div class='col c-2'>{{metrics.penUp}}</div></div>
          <div class='row'><div class='col'>Pen lifts</div><div class='col c-2'>{{metrics.lifts}} over {{metrics.paths}} paths</div></div>
          <div class='row' v-if='metrics.shortStrokes'>
            <div class='col'>Short strokes</div>
            <div class='col c-2'>
              {{metrics.shortStrokes}}
              <template v-if='penPlan && penPlan.shortStrokes'>({{(penPlan.shortStrokes.share * 100).toFixed(1)}}%)</template>
            </div>
          </div>
          <div class='row' v-if='penPlan && penPlan.shortStrokes && penPlan.shortStrokes.warn'>
            <div class='col'></div>
            <div class='col c-2 warning'>More than 5% of strokes are under {{penPlan.shortStrokes.minStrokeLength}} mm, and will print as blots on a plotter that pools ink at each pen-down. Set Short strokes to join or drop them, or widen the spacing.</div>
          </div>
          <div class='row' v-if='metrics.dots'><div class='col'>Dots</div><div class='col c-2'>{{metrics.dots}}</div></div>
          <div class='row' v-if='metrics.saved'><div class='col'>Optimizer</div><div class='col c-2'>{{metrics.saved}}</div></div>
          <div class='row' v-if='!metricsOptimized'><div class='col'></div><div class='col c-2 hint'>As drawn, before the optimizer. Exporting the SVG sorts, merges and simplifies the paths, which cuts the pen travel; these figures update then.</div></div>
          <template v-if='penPlan && penPlan.plan.steps.length'>
            <div class='row'>
              <div class='col'>Pens, in order<param-info k='penPlan'></param-info></div>
              <div class='col c-2'>{{penPlan.plan.steps.length}} pen{{penPlan.plan.steps.length === 1 ? '' : 's'}}, {{penPlan.plan.penChanges}} change{{penPlan.plan.penChanges === 1 ? '' : 's'}}&nbsp;<a href='#' @click.prevent='doExportPenPlan'>plan (.txt)</a></div>
            </div>
            <div class='row pen-step' v-for='step in penPlan.plan.steps' :key='step.step'>
              <div class='col'><span class='pen-swatch' :style="{background: step.color, height: Math.max(2, Math.min(8, step.width * 6)) + 'px'}"></span>{{step.step}}. {{step.width}} mm</div>
              <div class='col c-2'>{{step.layers.map(l => l.label + (l.passes > 1 ? ' x' + l.passes : '')).join(', ')}} &middot; {{formatSeconds(step.seconds)}}</div>
            </div>
          </template>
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
            <a href='#' @click.prevent='doExportToSVG' class='col export'>{{exporting ? 'Optimizing plot path...' : 'Plot-ready SVG'}}</a>
            <span class='col c-2'>Layered, in millimetres, light pens first; the pen plan is in its description.</span>
          </div>
          <div class='row'>
            <a href='#' @click.prevent='doExportToPNG' class='col export'>Preview image (.png)</a>
            <span class='col c-2'>The preview as a raster image.</span>
          </div>
          <div class='row'>
            <a href='#' @click.prevent='copyDebugInfo' class='col export'>{{debugCopied ? 'Copied!' : 'Copy debug info'}}</a>
            <span class='col c-2'>Your settings, view and what was drawn, as text to paste into a bug report.</span>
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

        <div class='info-panel' v-if='infoEntry'>
          <div class='info-head'>
            <strong>{{infoEntry.label}}</strong>
            <span class='info-units'>{{infoEntry.units}}</span>
            <a href='#' class='info-close' @click.prevent='infoKey = null' aria-label='Close'>&times;</a>
          </div>
          <p>{{infoEntry.what}}</p>
          <div class='info-related' v-if='infoEntry.related && infoEntry.related.length'>
            Related:
            <a href='#' v-for='r in infoEntry.related' :key='r' @click.prevent='openInfo(r)'>{{labelOf(r)}}</a>
          </div>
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
import ParamInfo from './components/ParamInfo.vue';
import { PARAM_INFO } from './paramInfo';
import { SYMBOLS } from './core/symbols';
import { VARIABLES } from './core/variables';
import { parseCoordinates } from './core/coordinates';
import { liftWeight, MAX_PITCH } from './dem/horizonRegion';
// Not imported from core/text: that pulls in the glyphs, which only the worker needs.
const TEXT_FONTS = [{ id: 'sans', name: 'Sans' }, { id: 'serif', name: 'Serif' }, { id: 'script', name: 'Script' }];
const TEXT_ANCHORS = [
  'top-left', 'top', 'top-right', 'left', 'centre', 'right', 'bottom-left', 'bottom', 'bottom-right',
];
import { createPage } from './core/page';
import { loadProfiles, storeProfiles, captureProfile, applyProfile, currentPenWidth, BUILTIN_PROFILES } from './penProfiles';
import { PRESETS, getPreset, applyPreset } from './presets';
import { viewLightAzimuth, drapeAfterSelection } from './lighting';
import { GEOMETRY_INPUTS, DEEP_INPUTS, MIXED_INPUTS, STYLE_INPUTS, PREVIEW_INPUTS } from './renderInputs';
import { ALGORITHMS, getAlgorithm } from './core/algorithms/index';
import { PEN_DEFAULT_KEYS } from './core/layerOptions';
import { layerGeometryKey } from './core/layerKey';
import { newLayer } from './layers';
import { needsFullRenderBeforeExport } from './renderPolicy';

// Altitude is set on a log slider, 100 m to 100 km: the difference between
// 200 and 400 m matters as much as between 20 and 40 km.
const ALT_MIN = 100;
const ALT_DECADES = 3;

/**
 * The technique settings the panel edits, by their state names (`contourInterval`,
 * `hatchAngle`, ...): the schema options that are not pen defaults (those stay
 * sheet settings). Each becomes a computed property reading and writing the
 * layers; see `layerSetting` and `setLayerSetting`.
 */
const TECHNIQUE_SETTINGS = [...new Set(
  Object.values(ALGORITHMS).flatMap((a) => a.options.filter((o) => !PEN_DEFAULT_KEYS.includes(o.key)).map((o) => o.stateKey))
)];

let nextTextId = 1;
let nextMarkerId = 1;

function download(blob, name) {
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  window.URL.revokeObjectURL(url);
}

/** Below this the panel stays an overlay: there is no room for a column and a useful map. */
const DOCK_MIN_WIDTH = 1000;

export default {
  name: 'App',
  data() {
    return appState;
  },
  components: { Loading, About, EditableLabel, FindBounds, ParamInfo },

  mounted() {
    this.onResize = () => { appState.windowWidth = window.innerWidth; appState.sizeDirty = true; if (appState.settingsDocked) appState.updateSizes(); };
    window.addEventListener('resize', this.onResize, true);
    this.onDragEnd = () => this.endDrag();
    this.onDragStart = (event) => this.onRangePointerDown(event);
    window.addEventListener('pointerdown', this.onDragStart, true);
    window.addEventListener('pointerup', this.onDragEnd, true);
    window.addEventListener('pointercancel', this.onDragEnd, true);
    window.addEventListener('blur', this.onDragEnd);
    // Keyboard arrows fire change per step without a pointer; harmless when not dragging.
    window.addEventListener('change', this.onDragEnd, true);
    appState.init();
    appState.penProfiles = loadProfiles();

    // Re-render on any setting that changes the geometry. Doing this by list
    // rather than a deep watcher on everything keeps typing in a number field
    // from firing a render per keystroke on unrelated state. Objects edited in
    // place (track files, selections, text, markers) are watched deeply.
    const rerender = () => { if (this.shouldDraw) this.scheduleRender(); };
    this.unwatch = GEOMETRY_INPUTS.filter((key) => key !== 'markers').map((key) =>
      this.$watch(key, rerender, { deep: DEEP_INPUTS.includes(key) })
    );
    this.unwatch.push(
      this.$watch('markers', () => {
        if (appState.updateMarkerDots) appState.updateMarkerDots();
        rerender();
      }, { deep: true })
    );
    // Pens and paper only re-colour the last render; the geometry is unchanged.
    // `skylinePen` is an object edited in place, so it is watched deeply.
    STYLE_INPUTS.forEach((key) => {
      this.unwatch.push(
        this.$watch(key, () => { if (this.shouldDraw && appState.restyle) appState.restyle(); }, { deep: key === 'skylinePen' })
      );
    });
    // The layers are both: a pen or a name only re-colours the last render, any
    // other change (technique, options, order, ...) needs the worker. A deep watch
    // cannot tell which it was, so compare the geometry key with the last one seen.
    this.layerGeometry = layerGeometryKey(this.layers);
    MIXED_INPUTS.forEach((key) => {
      this.unwatch.push(
        this.$watch(key, () => {
          const geometry = layerGeometryKey(this.layers);
          if (geometry === this.layerGeometry) {
            if (this.shouldDraw && appState.restyle) appState.restyle();
          } else {
            this.layerGeometry = geometry;
            rerender();
          }
        }, { deep: true })
      );
    });
    // Display-only, so repaint from the last render rather than making a new one.
    // The sheet outline on the map follows the camera settings immediately; it
    // is cheap, so it is not debounced like a render.
    ['lookDown', 'cameraAuto', 'cameraAltitude', 'cameraMaxDistanceKm', 'cameraExaggeration',
     'paper', 'orientation', 'margin'].forEach((key) => {
      this.unwatch.push(this.$watch(key, () => appState.updateFootprint && appState.updateFootprint()));
    });
    // The map leans to preview the look-down angle.
    this.unwatch.push(
      this.$watch('lookDown', () => appState.syncPitchToLookDown && appState.syncPitchToLookDown())
    );
    PREVIEW_INPUTS.forEach((key) => {
      this.unwatch.push(this.$watch(key, () => appState.redrawPreview && appState.redrawPreview()));
    });
  },

  beforeDestroy() {
    window.removeEventListener('resize', this.onResize, true);
    window.removeEventListener('pointerdown', this.onDragStart, true);
    window.removeEventListener('pointerup', this.onDragEnd, true);
    window.removeEventListener('pointercancel', this.onDragEnd, true);
    window.removeEventListener('blur', this.onDragEnd);
    window.removeEventListener('change', this.onDragEnd, true);
    (this.unwatch || []).forEach((stop) => stop());
    clearTimeout(this.renderTimer);
  },

  computed: {
    // One control, many layers: each technique setting reads from the first layer
    // that has it and writes to every layer that has it, so a control still drives
    // every technique that shares the setting (the contour interval, say).
    ...Object.fromEntries(TECHNIQUE_SETTINGS.map((stateKey) => [stateKey, {
      get() { return this.layerSetting(stateKey); },
      set(value) { this.setLayerSetting(stateKey, value); },
    }])),
    wantsDock() {
      return this.settingsOpen && this.shouldDraw && this.windowWidth >= DOCK_MIN_WIDTH;
    },
    /** Drawn by the camera rather than as a map; see isHorizon in main.js. */
    isHorizon() {
      return Number(this.lookDown) < MAX_PITCH + 0.25;
    },
    /** Max distance on a log scale: 5 km to 3000 km is too wide a range for a straight slider. */
    maxDistanceSlider: {
      get() {
        const km = Math.max(5, Number(this.cameraMaxDistanceKm) || 5);
        return Math.round((Math.log10(km / 5) / Math.log10(600)) * 1000);
      },
      set(t) {
        const km = 5 * Math.pow(600, Number(t) / 1000);
        this.cameraMaxDistanceKm = km < 50 ? Math.round(km) : km < 500 ? Math.round(km / 10) * 10 : Math.round(km / 50) * 50;
      },
    },
    altitudeSlider: {
      get() {
        const a = Math.max(ALT_MIN, Number(this.cameraAltitude) || ALT_MIN);
        return Math.round((Math.log10(a / ALT_MIN) / ALT_DECADES) * 1000);
      },
      set(t) {
        const a = ALT_MIN * Math.pow(10, (ALT_DECADES * Number(t)) / 1000);
        // Round to a sensible number of figures for the box beside it.
        const step = a < 1000 ? 10 : a < 10000 ? 50 : 500;
        this.cameraAltitude = Math.round(a / step) * step;
      },
    },
    /** How much of the relief height a tilted camera still draws as lift. */
    reliefShare() {
      return liftWeight(Number(this.lookDown));
    },
    /**
     * Relief height does something from above, and in a camera view only while
     * the lift has not faded out; below 30 degrees the perspective alone shows
     * the relief, so the setting would be a dead control.
     */
    showsReliefHeight() {
      return this.hasRelief && (!this.isHorizon || this.reliefShare > 0);
    },
    /**
     * Tonal levels quantise hatch spacing into steps. From above that only
     * applies to fixed-angle hatching; the camera view always hatches by level.
     */
    usesTonalLevels() {
      return this.toneStyle === 'hatch' && (this.isHorizon || this.hatchDirection === 'angle');
    },
    infoEntry() {
      return (this.infoKey && PARAM_INFO[this.infoKey]) || null;
    },
    textFonts() {
      return TEXT_FONTS;
    },
    symbols() {
      return SYMBOLS;
    },
    variables() {
      return VARIABLES;
    },
    textAnchors() {
      return TEXT_ANCHORS;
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
    /**
     * The techniques of the enabled layers, in plot order (one entry per layer).
     * It changes only when layers are added, removed, toggled or reordered, not
     * when a setting or a pen is edited.
     */
    techniques() {
      return this.layers.filter((layer) => layer.enabled).map((layer) => layer.technique);
    },
    algorithmDescription() {
      const distinct = [...new Set(this.techniques)];
      if (distinct.length === 0) return '';
      if (distinct.length > 1) return 'Multiple algorithms selected. Results may overlap.';
      const found = this.algorithms.find((a) => a.id === distinct[0]);
      return found ? found.description : '';
    },
    canDrape() {
      // Draping only moves planar linework; with ridge lines alone it is a
      // switch that does nothing, so it is not offered.
      return this.algorithms.some(
        (a) => a.planar && this.techniques.includes(a.id)
      );
    },
    /** Whether anything on the sheet is drawn as displaced scanlines. */
    drawsRows() {
      return this.techniques.includes('ridgeline');
    },
    /**
     * The camera view hatches with lines between the depth lines, so their
     * count sets the shading too, whether or not the ridge lines are drawn.
     */
    /** What a line distance comes to on this sheet, in the map view; the camera view's depends on the ground. */
    ridgeSpacingLines() {
      const spacing = Number(this.ridgeSpacing);
      if (!(spacing > 0) || this.isHorizon) return null;
      const page = createPage({ paper: this.paper, orientation: this.orientation, margin: Number(this.margin) });
      return Math.floor(page.drawable.height / spacing) + 1;
    },
    /** The profiles that ship with the app, then the ones saved in this browser. */
    allProfiles() {
      return [...BUILTIN_PROFILES.filter((b) => !this.penProfiles.some((p) => p.name === b.name)), ...this.penProfiles];
    },
    showsLineCount() {
      return this.drawsRows || (this.isHorizon && this.toneStyle === 'hatch' &&
        this.techniques.includes('hillshade-hatching'));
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
      return this.techniques.some(a => a.indexOf('contours') === 0 || a === 'tanaka');
    },
    isLit() {
      return this.techniques.some(a => a === 'tanaka' || a === 'hillshade-hatching' || a === 'hachures-lehmann');
    },
    variesWeight() {
      return this.techniques.some(a => ['tanaka', 'contours-by-level', 'hachures-lehmann', 'drainage'].includes(a));
    },
    presets() {
      return PRESETS;
    },
    /** Where the light following the view comes from, in words. */
    lightDescription() {
      const a = viewLightAzimuth(Number(this.lookDown));
      const where = this.isHorizon
        ? (a < 240 ? 'behind your left shoulder' : a < 300 ? 'your left' : 'ahead and to the left')
        : 'the top left of the sheet';
      return `${where} (${Math.round(a)}° from the top of the sheet)`;
    },
    currentPreset() {
      return getPreset(this.presetId);
    },
    isFlowFamily() {
      return this.techniques.some(a => a.indexOf('streamlines') === 0 || a === 'hachures');
    },
    /** The line pen's colour, for the preview and the test sheet. */
    lineColorHex() {
      const layer = this.layers.find((l) => l.enabled);
      const pen = layer ? Object.values(layer.pens)[0] : null;
      return pen ? pen.color : '#161616';
    },
  },

  watch: {
    /** Wide window and panel open: the panel takes its own column and the map gives way. */
    wantsDock(docked) {
      this.settingsDocked = docked;
      this.$nextTick(() => {
        appState.updateSizes();
        if (this.shouldDraw) appState.updateMap();
      });
    },
    techniques(after, before) {
      // Ridge lines with a planar layer and no drape cannot line up; see lighting.js.
      const planar = (id) => this.algorithms.some((a) => a.id === id && a.planar);
      this.drape = drapeAfterSelection(before || [], after, this.drape, planar);
    },
    angle(newValue) {
      if (window.map) window.map.setBearing(Number.parseFloat(newValue));
    },
    shouldDraw() {
      this.error = null;
      this.updateMap();
    },
  },

  methods: {
    /** The schema option of `technique` that the panel calls `stateKey`, or undefined. */
    layerOption(technique, stateKey) {
      return getAlgorithm(technique).options.find((o) => o.stateKey === stateKey);
    },

    /**
     * A technique setting's value: the first layer whose technique has it, else the
     * schema's default (the control may be on screen for no layer at all).
     */
    layerSetting(stateKey) {
      for (const layer of this.layers) {
        const option = this.layerOption(layer.technique, stateKey);
        if (option && option.key in layer.options) return layer.options[option.key];
      }
      for (const algorithm of this.algorithms) {
        const option = algorithm.options.find((o) => o.stateKey === stateKey);
        if (option) return option.default;
      }
      return undefined;
    },

    /** Write a technique setting to every layer whose technique has it. */
    setLayerSetting(stateKey, value) {
      for (const layer of this.layers) {
        const option = this.layerOption(layer.technique, stateKey);
        if (option) this.$set(layer.options, option.key, value);
      }
    },

    /** An algorithm's checkbox: checked when an enabled layer of it exists. */
    toggleTechnique(id, on) {
      if (on) {
        const off = this.layers.find((layer) => layer.technique === id && !layer.enabled);
        if (off) off.enabled = true;
        else if (!this.techniques.includes(id)) this.layers.push(newLayer(appState, id));
      } else {
        this.layers = this.layers.filter((layer) => layer.technique !== id);
      }
    },

    /** The pen the panel shows for a technique: its first layer's, first slot. */
    techniquePen(id) {
      const layer = this.layers.find((l) => l.technique === id && l.enabled);
      return layer ? layer.pens[getAlgorithm(id).pens[0].slot] : { color: '#161616', width: 0.25 };
    },

    onMainActionClick() {
      this.shouldDraw = !this.shouldDraw;
    },

    /** Coalesce a burst of slider movements into one render. */
    scheduleRender() {
      clearTimeout(this.renderTimer);
      this.renderTimer = null;
      if (appState.dragging) {
        // A slider is held: ask for a draft now. The render service finishes the
        // running job and keeps only the newest request, so this is paced by it.
        this.draftsRequested = true;
        appState.updateMap({ draft: true });
        return;
      }
      this.renderTimer = setTimeout(() => {
        this.renderTimer = null;
        this.updateMap();
      }, 250);
    },

    onRangePointerDown(event) {
      const t = event.target;
      if (t && t.tagName === 'INPUT' && t.type === 'range') appState.dragging = true;
    },

    /** Let go of a slider (or lose the pointer, or the window): one full render. */
    endDrag() {
      if (!appState.dragging) return;
      appState.dragging = false;
      // Only when a draft went out: a click that moved nothing needs no render.
      if (this.draftsRequested && this.shouldDraw) this.scheduleRender();
      this.draftsRequested = false;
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

    async copyDebugInfo() {
      const text = JSON.stringify(appState.debugInfo(), null, 2);
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        // No clipboard permission (an insecure origin, say): select it in a box instead.
        const box = document.createElement('textarea');
        box.value = text;
        document.body.appendChild(box);
        box.select();
        const ok = document.execCommand && document.execCommand('copy');
        document.body.removeChild(box);
        if (!ok) {
          window.prompt('Copy this (Ctrl+C):', text.slice(0, 2000));
          return;
        }
      }
      this.debugCopied = true;
      setTimeout(() => { this.debugCopied = false; }, 2000);
    },

    async doExportToSVG() {
      this.exporting = true;
      try {
        // A debounced render not yet sent, or a draft on screen: render in full
        // first. The service then holds the export until that render has landed.
        if (needsFullRenderBeforeExport({ timerPending: !!this.renderTimer, previewDraft: appState.previewDraft })) {
          clearTimeout(this.renderTimer);
          this.renderTimer = null;
          appState.updateMap();
        }
        const svg = await appState.exportToSVG();
        if (!svg) {
          this.error = 'Nothing has been rendered yet.';
          return;
        }
        download(new Blob([svg], { type: 'image/svg+xml' }), (this.mapName || 'peak-map') + '.svg');
      } catch (error) {
        this.error = error.message;
      } finally {
        this.exporting = false;
      }
    },

    // --- text -------------------------------------------------------------
    addText(asTitle) {
      const id = nextTextId++;
      this.textItems.push(asTitle
        ? { id, text: this.mapName || 'Title', font: 'serif', size: 7, anchor: 'bottom', at: null, dx: 0, dy: 0,
            rotation: 0, perspective: '', color: this.lineColorHex, width: currentPenWidth(this), clear: true }
        : { id, text: 'Text', font: 'sans', size: 4, anchor: 'top-left', at: null, dx: 0, dy: 0,
            rotation: 0, perspective: '', color: this.lineColorHex, width: currentPenWidth(this), clear: true });
      return id;
    },
    /** A new text item, then wait for the click that says where on the sheet. */
    addTextOnSheet() {
      const id = this.addText(false);
      this.pickText(id, () => this.removeText(id));
    },
    removeText(id) {
      if (this.picking === 'text-' + id) appState.cancelPick();
      const at = this.textItems.findIndex((t) => t.id === id);
      if (at >= 0) this.textItems.splice(at, 1);
    },
    /**
     * Wait for a click on the sheet to put this text there; again to cancel. The
     * clicked spot is where the middle of the text goes, and the anchor menu then
     * moves that to a corner or an edge if wanted. `unavailable` runs if there is
     * no sheet drawn to click on.
     */
    pickText(id, unavailable) {
      const key = 'text-' + id;
      if (this.picking === key) {
        appState.cancelPick();
        return;
      }
      const ready = appState.pickSheetPoint((spot) => {
        const item = this.textItems.find((t) => t.id === id);
        if (!item) return;
        this.$set(item, 'at', spot);
        item.anchor = 'centre';
      });
      if (!ready) {
        if (unavailable) unavailable();
        this.error = 'There is no sheet drawn yet to click on.';
        return;
      }
      this.picking = key;
    },
    unplaceText(item) {
      this.$set(item, 'at', null);
    },
    /** Put `{name}` where the cursor is in that item's box, or at its end. */
    insertVariable(item, event) {
      const select = event.target;
      const name = select.value;
      select.value = '';
      if (!name) return;
      const box = select.closest('.text-item').querySelector('textarea');
      const token = `{${name}}`;
      const from = box ? box.selectionStart : item.text.length;
      const to = box ? box.selectionEnd : item.text.length;
      item.text = item.text.slice(0, from) + token + item.text.slice(to);
    },

    // --- symbols ------------------------------------------------------------
    addMarker(at = appState.mapCentre && appState.mapCentre()) {
      if (!at) return;
      this.markers.push({
        id: nextMarkerId++, coords: this.coordinatesOf(at), symbol: 'triangle', size: 4,
        color: this.lineColorHex, width: currentPenWidth(this), label: '', alwaysShow: false,
      });
    },
    coordinatesOf(at) {
      return `${at.lat.toFixed(5)}, ${at.lng.toFixed(5)}`;
    },
    /** Wait for a map click to place a new symbol, or move one; again to cancel. */
    pickMarker(target) {
      if (this.picking === target) {
        appState.cancelPick();
        return;
      }
      appState.pickPoint((at) => {
        if (target === 'new') this.addMarker(at);
        else {
          const marker = this.markers.find((m) => m.id === target);
          if (marker) marker.coords = this.coordinatesOf(at);
        }
      });
      this.picking = target;
    },
    removeMarker(id) {
      if (this.picking === id) appState.cancelPick();
      const at = this.markers.findIndex((m) => m.id === id);
      if (at >= 0) this.markers.splice(at, 1);
    },
    markerHint(marker) {
      if (!parseCoordinates(marker.coords)) {
        return 'Cannot read these coordinates. Try 40.3217, -7.6128 or 40°19\'18"N 7°36\'46"W.';
      }
      if (!this.shouldDraw) return null;
      const status = this.markerReport[marker.id];
      if (status === 'hidden') return 'Behind the ground in this view. Tick always show to draw it anyway.';
      if (status === 'off-sheet') return 'Not on this sheet.';
      return null;
    },

    // --- camera ---------------------------------------------------------------
    /** Leaving "match the zoom" starts from where it had the camera. */
    setCameraAuto(on) {
      if (!on && this.cameraInfo) {
        this.cameraAltitude = Math.max(50, Math.round(this.cameraInfo.altitude / 10) * 10);
      }
      this.cameraAuto = on;
    },

    // --- pen and paper ----------------------------------------------------
    async doExportTestSheet() {
      const { svg } = await appState.testSheetSvg({ color: this.lineColorHex, penWidth: currentPenWidth(this) });
      download(new Blob([svg], { type: 'image/svg+xml' }), 'peak-map-pen-test-a4.svg');
    },
    async fitTiming() {
      const sheet = await appState.testSheetSvg();
      this.timingFit = sheet.fit([this.timingT1, this.timingT2, this.timingT3].map(Number));
    },
    useTiming() {
      const fit = this.timingFit;
      if (!fit || fit.error) return;
      this.drawSpeed = Math.round(fit.drawSpeed * 10) / 10;
      this.travelSpeed = Math.round(fit.travelSpeed * 10) / 10;
      this.penLiftTime = Math.round(fit.penLiftTime * 100) / 100;
    },
    saveProfile() {
      const name = (this.penProfileName || '').trim();
      if (!name) {
        this.error = 'Give the profile a name first.';
        return;
      }
      const list = this.penProfiles.filter((p) => p.name !== name);
      list.push({ name, values: captureProfile(this) });
      list.sort((a, b) => a.name.localeCompare(b.name));
      this.penProfiles = list;
      if (!storeProfiles(list)) this.error = 'This browser would not store the profile; it lasts until the page closes.';
    },
    applyProfile(profile) {
      applyProfile(this, profile.values);
      this.penProfileName = profile.name;
    },
    deleteProfile(profile) {
      this.penProfiles = this.penProfiles.filter((p) => p.name !== profile.name);
      storeProfiles(this.penProfiles);
    },

    // --- presets and the pen plan ----------------------------------------
    onPresetChosen(id) {
      const preset = getPreset(id);
      if (!preset) {
        this.presetId = '';
        return;
      }
      const frameWidth = appState.frameWidthMetres ? appState.frameWidthMetres() : null;
      applyPreset(this, preset, { frameWidth });
    },
    formatSeconds(s) {
      const m = s / 60;
      return m < 1 ? `${Math.round(s)} s` : m < 60 ? `${m.toFixed(1)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`;
    },
    doExportPenPlan() {
      if (!this.penPlan) return;
      download(new Blob([this.penPlan.text], { type: 'text/plain' }), (this.mapName || 'peak-map') + '-pens.txt');
    },

    // --- explanations -----------------------------------------------------
    labelOf(key) {
      return (PARAM_INFO[key] && PARAM_INFO[key].label) || key;
    },
    openInfo(key) {
      this.infoKey = key;
      this.$nextTick(() => {
        const el = this.$el.querySelector(`[data-info="${key}"]`);
        if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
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
.text-item .text-spot
  opacity 0.7

.text-item .coordinates, .text-item .marker-label
  flex 1
  min-width 0
.text-item .warning
  font-size 12px
/* As wide as the box, not as wide as its longest explanation. */
.text-item select.variables
  width 100%
  min-width 0
.passes
  flex-wrap wrap
  row-gap 2px
  min-width 0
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
.draft-badge {
  position: absolute;
  z-index: 4;
  top: 8px;
  left: 8px;
  padding: 1px 6px;
  font-size: 10px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  border-radius: 3px;
  pointer-events: none;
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


/* Docked: the settings are their own column and the map takes what is left. */
.docked #app {
  height: 100%;
  display: flex;
  flex-direction: column;
  box-shadow: none;
  border-right: 1px solid border-color;
}
.docked .settings-form {
  flex: 1;
  min-height: 0;
  max-height: none;
}
.docked #progress {
  left: app-width;
  width: calc(100% - app-width);
  top: 0;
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

/* Lettering: one block per item, the text above its controls. */
.settings-form .text-item {
  margin: 6px 0 10px 0;
  padding: 6px 0 6px 8px;
  border-left: 2px solid rgba(0, 0, 0, 0.15);
}
.settings-form .text-item textarea {
  width: 100%;
  box-sizing: border-box;
  font: inherit;
  resize: vertical;
}
.settings-form .text-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-top: 4px;
  font-size: 12px;
}
.settings-form .text-controls input[type='color'] { width: 28px; height: 20px; padding: 0; }
.settings-form .profile-name { width: 150px; }
.settings-form .warning { color: #a4471b; font-size: 12px; }
.settings-form .pen-step { font-size: 12px; }
.settings-form .pen-swatch {
  display: inline-block;
  width: 18px;
  margin-right: 6px;
  vertical-align: middle;
  border-radius: 1px;
}
.settings-form input[type='number'].wide-number { max-width: 64px; }

/* The open explanation stays in view at the foot of the panel while it scrolls. */
.settings-form .info-panel {
  position: sticky;
  bottom: -8px;
  margin: 8px 0 0 0;
  padding: 10px 4px 12px 4px;
  background: #fff;
  border-top: 1px solid rgba(0, 0, 0, 0.2);
  box-shadow: 0 -4px 10px rgba(0, 0, 0, 0.08);
  font-size: 13px;
  line-height: 1.45;
  max-height: 45vh;
  overflow-y: auto;
}
.settings-form .info-panel p { margin: 6px 0; }
.settings-form .info-head { display: flex; align-items: baseline; gap: 8px; }
.settings-form .info-units { flex: 1; opacity: 0.6; font-size: 12px; }
.settings-form .info-close { text-decoration: none; font-size: 18px; line-height: 1; }
.settings-form .info-related { font-size: 12px; }
.settings-form .info-related a { margin-left: 8px; }
</style>
