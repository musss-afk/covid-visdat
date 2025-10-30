document.addEventListener("DOMContentLoaded", function() {
    // --- 1. SETUP ---
    let timer;
    let isPlaying = false;
    let selectedMetric = 'New Cases';
    let allData, nestedData, dateRange, filteredDateRange, geoData;
    let dataByProvinceByDate = new Map();

    // Kamus Penerjemah (Tetap)
    const geoJsonToCsvNameMap = {
        "Jakarta Raya": "DKI Jakarta",
        "Yogyakarta": "Daerah Istimewa Yogyakarta",
        "North Kalimantan": "Kalimantan Utara",
        "Bangka-Belitung": "Kepulauan Bangka Belitung"
    };
    function getCsvName(geoJsonName) {
        return geoJsonToCsvNameMap[geoJsonName] || geoJsonName;
    }
    
    // Formatters (Tetap)
    const parseDate = d3.timeParse("%m/%d/%Y");
    const formatDate = d3.timeFormat("%b %d, %Y");
    const formatNumber = d3.format(",.0f");

    // Dimensi (Tetap)
    const mapContainerWidth = 600;
    const mapHeight = 550;
    const contextMargin = { top: 10, right: 20, bottom: 30, left: 50 }; 
    const contextChartWidth = 400; 
    const contextChartHeight = 500; 
    const contextWidth = contextChartWidth - contextMargin.left - contextMargin.right;
    const contextHeight = contextChartHeight - contextMargin.top - contextMargin.bottom;
    // ------------------------------------

    // Map SVG (Tetap)
    const svg = d3.select("#map-chart")
        .attr("viewBox", `0 0 ${mapContainerWidth} ${mapHeight}`); 
    const mapGroup = svg.append("g"); 

    // Context (Timeline) SVG (Tetap)
    const contextSvg = d3.select("#context-chart")
        .attr("viewBox", `0 0 ${contextChartWidth} ${contextChartHeight}`)
        .append("g")
        .attr("transform", `translate(${contextMargin.left},${contextMargin.top})`);

    // --- === PERUBAHAN: DARI TOOLTIP KE POPUP === ---
    // Hapus: const tooltip = d3.select("#tooltip");
    // Elemen Pop-up Baru
    const popupContainer = d3.select("#popup-container");
    const popupContent = d3.select("#popup-content");
    const popupClose = d3.select("#popup-close");
    // ----------------------------------------------

    // Scales (Tetap)
    const colorScale = d3.scaleSequential((t) => d3.interpolateRdYlGn(1 - t)).domain([0, 1000]); 
    const contextXScale = d3.scaleTime().range([0, contextWidth]);
    const contextYScale = d3.scaleLinear().range([contextHeight, 0]);

    // UI Elements (Tetap)
    const dateSlider = d3.select("#date-slider");
    const dateDisplay = d3.select("#date-display");
    const playPauseButton = d3.select("#play-pause-button");
    const metricSelect = d3.select("#metric-select");

    // Proyeksi Peta (Tetap)
    const projection = d3.geoMercator()
        .center([118, -2]) 
        .scale(1100)
        .translate([mapContainerWidth / 2, mapHeight / 2]);
    const path = d3.geoPath().projection(projection);

    // --- 2. DATA LOADING & PROCESSING (Tetap) ---
    Promise.all([
        d3.csv("covid_indonesia_province_cleaned.csv", d => {
            d.Date = parseDate(d.Date);
            d['New Cases'] = +d['New Cases'];
            d['New Deaths'] = +d['New Deaths'];
            d['Total Cases'] = +d['Total Cases'];
            d['Total Deaths'] = +d['Total Deaths'];
            // Tambahkan Total Recovered
            d['Total Recovered'] = +d['Total Recovered'];
            d.Province = d.Province.trim();
            return d;
        }),
        d3.json("indonesia-provinces.json") 
    ]).then(([covidData, indonesiaGeo]) => {
        allData = covidData;
        geoData = indonesiaGeo; 
        
        nestedData = d3.group(allData, d => d.Date);
        dateRange = Array.from(nestedData.keys()).sort(d3.ascending);
        filteredDateRange = dateRange;
        
        dataByProvinceByDate = new Map();
        for (let [date, values] of nestedData.entries()) {
            const provinceMap = new Map();
            for (let row of values) {
                provinceMap.set(row.Province, row);
            }
            dataByProvinceByDate.set(date, provinceMap);
        }
        
        dateSlider.attr("max", dateRange.length - 1);
        updateColorScale(); 
        setupContextChart(); 
        drawMap(); 
        update(0); 

        // --- 3. EVENT LISTENERS (Menambahkan listener Pop-up) ---
        playPauseButton.on("click", togglePlay);
        dateSlider.on("input", () => update(+dateSlider.property("value")));
        metricSelect.on("change", () => {
            selectedMetric = metricSelect.property("value");
            updateContextChart(); 
            updateColorScale(); 
            update(+dateSlider.property("value"));
        });
        
        // --- BARU: Listener untuk tombol tutup pop-up ---
        popupClose.on("click", hidePopup);
        // ------------------------------------------------

    }).catch(error => {
        console.error("Error loading data:", error);
    });

    // --- 4. MAP DRAWING & ZOOM (LOGIKA INTERAKSI BERUBAH) ---
    function drawMap() {
        mapGroup.selectAll("path.province")
            .data(geoData.features)
            .enter()
            .append("path")
            .attr("class", "province")
            .attr("d", path)
            .attr("fill", "#444") 
            // --- === PERUBAHAN: HAPUS SEMUA .on("mouse...") === ---
            // .on("mouseover", ...) DIHAPUS
            // .on("mousemove", ...) DIHAPUS
            // .on("mouseout", ...) DIHAPUS
            
            // --- === BARU: TAMBAHKAN .on("click") === ---
            .on("click", (event, d) => {
                // Ambil data untuk provinsi yang di-klik
                const geoJsonName = d.properties.name; 
                const csvName = getCsvName(geoJsonName); 
                const currentDate = filteredDateRange[+dateSlider.property("value")];
                const provinceData = dataByProvinceByDate.get(currentDate)?.get(csvName);
                
                // Tampilkan pop-up dengan data tersebut
                showPopup(geoJsonName, provinceData);
            });
            // -------------------------------------------
            
        const zoom = d3.zoom()
            .scaleExtent([1, 8]) 
            .on("zoom", (event) => {
                mapGroup.attr("transform", event.transform);
            });
        svg.call(zoom);
    }
    
    // --- === 5. FUNGSI POP-UP BARU === ---
    function showPopup(provinceName, data) {
        // Hentikan animasi jika sedang berjalan
        if (isPlaying) {
            togglePlay();
        }
        
        // Buat konten HTML untuk pop-up
        let content = `<h4>${provinceName}</h4>`;
        if (data) {
            content += `
                <p class="new-cases">Kasus Baru: <span>${formatNumber(data['New Cases'])}</span></p>
                <p class="new-deaths">Kematian Baru: <span>${formatNumber(data['New Deaths'])}</span></p>
                <hr style="border: none; border-top: 1px solid #444; margin: 10px 0;">
                <p>Total Kasus: <span>${formatNumber(data['Total Cases'])}</span></p>
                <p>Total Kematian: <span>${formatNumber(data['Total Deaths'])}</span></p>
                <p>Total Sembuh: <span>${formatNumber(data['Total Recovered'])}</span></p>
            `;
        } else {
            content += `<p>Tidak ada data untuk tanggal ini.</p>`;
        }
        
        // Set konten dan tampilkan pop-up
        popupContent.html(content);
        popupContainer.classed("visible", true);
    }

    function hidePopup() {
        popupContainer.classed("visible", false);
    }
    // ---------------------------------------

    
    // --- 6. CONTEXT CHART (Tetap Sama) ---
    function setupContextChart() {
        const weeklyTotals = d3.rollups(allData, v => d3.sum(v, d => d[selectedMetric]), d => d3.timeWeek.floor(d.Date))
            .map(([date, value]) => ({ date, value }))
            .sort((a, b) => a.date - b.date);
        contextXScale.domain(d3.extent(weeklyTotals, d => d.date));
        contextYScale.domain([0, d3.max(weeklyTotals, d => d.value)]);
        const weeks = d3.timeWeek.range(contextXScale.domain()[0], contextXScale.domain()[1]);
        const barWidth = (contextWidth / weeks.length);
        contextSvg.append("g").attr("class", "context-axis").attr("transform", `translate(0,${contextHeight})`).call(d3.axisBottom(contextXScale).ticks(d3.timeYear.every(1)));
        contextSvg.append("g").attr("class", "context-y-axis").call(d3.axisLeft(contextYScale).ticks(5).tickFormat(d3.format("~s")));
        contextSvg.append("text").attr("class", "y-axis-label").attr("transform", "rotate(-90)").attr("y", 0 - contextMargin.left).attr("x", 0 - (contextHeight / 2)).attr("dy", "1em").text(selectedMetric);
        contextSvg.append("g").attr("class", "context-bars").selectAll("rect").data(weeklyTotals).join("rect").attr("x", d => contextXScale(d.date)).attr("y", d => contextYScale(d.value)).attr("width", barWidth > 1 ? barWidth - 1 : barWidth).attr("height", d => contextHeight - contextYScale(d.value));
        const annotations = [{ date: "2021-07-15", label: "Puncak Delta" }, { date: "2022-02-15", label: "Puncak Omicron" }];
        annotations.forEach(ann => {
            const xPos = contextXScale(parseDate(ann.date.replace(/-/g, '/')));
            const g = contextSvg.append("g");
            g.append("line").attr("class", "annotation-line").attr("x1", xPos).attr("x2", xPos).attr("y1", 0).attr("y2", contextHeight);
            g.append("text").attr("class", "annotation-text").attr("x", xPos).attr("y", 10).text(ann.label);
        });
        const brush = d3.brushX().extent([[0, 0], [contextWidth, contextHeight]]).on("end", brushed);
        contextSvg.append("g").attr("class", "brush").call(brush);
        function brushed({ selection }) {
            if (selection) {
                const [x0, x1] = selection.map(contextXScale.invert);
                filteredDateRange = dateRange.filter(d => d >= x0 && d <= x1);
            } else {
                filteredDateRange = dateRange;
            }
            dateSlider.attr("max", filteredDateRange.length - 1);
            dateSlider.property("value", 0);
            updateColorScale(); 
            update(0);
            // Sembunyikan pop-up saat brush diubah
            hidePopup(); 
        }
    }
    
    // --- 7. UPDATE CONTEXT CHART (Menambahkan hidePopup) ---
    function updateContextChart() {
        // Sembunyikan pop-up saat metrik diubah
        hidePopup();
        
        const weeklyTotals = d3.rollups(allData, v => d3.sum(v, d => v[selectedMetric]), d => d3.timeWeek.floor(d.Date))
            .map(([date, value]) => ({ date, value }))
            .sort((a, b) => a.date - b.date);
        contextYScale.domain([0, d3.max(weeklyTotals, d => d.value)]);
        const weeks = d3.timeWeek.range(contextXScale.domain()[0], contextXScale.domain()[1]);
        const barWidth = (contextWidth / weeks.length);
        contextSvg.select(".context-y-axis").transition().duration(500).call(d3.axisLeft(contextYScale).ticks(5).tickFormat(d3.format("~s")));
        contextSvg.select(".y-axis-label").text(selectedMetric);
        const bars = contextSvg.select(".context-bars").selectAll("rect").data(weeklyTotals);
        bars.join( 
            enter => enter.append("rect").attr("x", d => contextXScale(d.date)).attr("width", barWidth > 1 ? barWidth - 1 : barWidth).attr("y", contextHeight).attr("height", 0)
                .call(enter => enter.transition().duration(500).attr("y", d => contextYScale(d.value)).attr("height", d => contextHeight - contextYScale(d.value))),
            update => update.call(update => update.transition().duration(500).attr("y", d => contextYScale(d.value)).attr("height", d => contextHeight - contextYScale(d.value))),
            exit => exit.call(exit => exit.transition().duration(500).attr("y", contextHeight).attr("height", 0).remove())
        );
    }
    
    // --- 8. FUNGSI LAINNYA (Menambahkan hidePopup) ---
    function updateColorScale() {
        let maxVal = 0;
        let dataToScan = (filteredDateRange.length > 0) ? filteredDateRange : dateRange;
        for (const date of dataToScan) {
            const dailyData = nestedData.get(date);
            if (dailyData) {
                const dailyMax = d3.max(dailyData, d => d[selectedMetric]);
                if (dailyMax > maxVal) maxVal = dailyMax;
            }
        }
        colorScale.domain([0, maxVal > 0 ? maxVal : 1]);
    }

    function update(dateIndex) {
        if (!filteredDateRange || filteredDateRange.length === 0) return;
        const currentDate = filteredDateRange[dateIndex];
        dateDisplay.text(formatDate(currentDate));
        dateSlider.property("value", dateIndex);
        
        // Sembunyikan pop-up saat slider bergerak
        if (isPlaying) {
            hidePopup();
        }

        const currentDataByProvince = dataByProvinceByDate.get(currentDate);
        if (!currentDataByProvince) return; 
        mapGroup.selectAll("path.province")
            .transition()
            .duration(isPlaying ? 150 : 0) 
            .attr("fill", d => {
                const geoJsonName = d.properties.name;
                const csvName = getCsvName(geoJsonName);
                const provinceData = currentDataByProvince.get(csvName); 
                if (provinceData) {
                    return colorScale(provinceData[selectedMetric]);
                } else {
                    return "#444"; 
                }
            });
    }

    function togglePlay() {
        if (isPlaying) {
            clearInterval(timer);
            playPauseButton.text("Play");
        } else {
            // Sembunyikan pop-up saat animasi dimulai
            hidePopup();
            playPauseButton.text("Pause");
            timer = setInterval(() => {
                let currentValue = +dateSlider.property("value");
                let maxValue = +dateSlider.attr("max");
                if (currentValue < maxValue) {
                    currentValue++;
                    update(currentValue);
                } else {
                    clearInterval(timer);
                    isPlaying = false;
                    playPauseButton.text("Play");
                }
            }, 150); 
        }
        isPlaying = !isPlaying;
    }
});