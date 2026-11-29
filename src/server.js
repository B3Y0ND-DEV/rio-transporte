const express = require("express");
const { DatabaseSync } = require("node:sqlite");
const path = require("node:path");


const app = express();
app.use(express.static(path.join(__dirname, "..", "public")));
const PORTA = process.env.PORT || 3000;


const caminhoBanco = process.env.DB_PATH || path.join(__dirname, "..", "dados", "rio.db");
const banco = new DatabaseSync(caminhoBanco, { readOnly: true} );

const consultaParada = banco.prepare(
    "SELECT stop_id, stop_name, stop_lat, stop_lon FROM stops WHERE stop_id = ?"
);

const consultaLinhas = banco.prepare(`
    SELECT DISTINCT r.route_short_name AS numero, r.route_long_name AS nome
    FROM stop_times st
    JOIN trips t ON t.trip_id = st.trip_id
    JOIN routes r ON r.route_id = t.route_id
    WHERE st.stop_id = ?
    ORDER BY r.route_short_name
`);


const consultaCaixa = banco.prepare(`
    SELECT stop_id, stop_name, stop_lat, stop_lon
    FROM stops
    WHERE stop_lat BETWEEN ? AND ?
        AND stop_lon BETWEEN ? AND ?
    `);

function distanciaMetros(lat1, lon1, lat2, lon2) {
    const R = 6371000; 
    const toRad = (valor) => (valor * Math.PI) / 180;

    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a = 
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2);

    const  c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    
    return R * c;

}





app.get("/paradas/proximas", (req, res) => {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const raio = Math.min(Number(req.query.raio ?? 500), 2000);

    if (Number.isNaN(lat) || Number.isNaN(lon) || Number.isNaN(raio)) {
        return res.status(400).json({ erro: "Informe lat e lon como números (raio em metros é opcional)"})
    }

    const grausLat = raio / 111320;
    const grausLon = grausLat / Math.cos((lat * Math.PI) / 180);

    const candidatas = consultaCaixa.all(lat - grausLat, lat + grausLat, lon - grausLon, lon + grausLon);

    const proximas = candidatas
        .map((p) => ({ ...p, distancia_m: Math.round(distanciaMetros(lat, lon, p.stop_lat, p.stop_lon)) }))
        .filter((p) => p.distancia_m <= raio)
        .sort((a, b) => a.distancia_m - b.distancia_m)
        .slice(0, 10);

        res.json(proximas);

});



app.get("/paradas/:id/linhas", (req, res) =>  {
    const linhas = consultaLinhas.all(req.params.id);
    res.json(linhas);
});


app.get("/paradas/:id", (req, res) => {
    const parada = consultaParada.get(req.params.id);

    if (!parada) {
        return res.status(404).json({ erro: "Parada não encontrada" });
    }

    res.json(parada);
});


const consultaBuscaLinhas = banco.prepare(`
    SELECT route_id, route_short_name AS numero, route_long_name AS nome
    FROM routes
    WHERE route_short_name LIKE ? OR route_long_name LIKE ?
    ORDER BY route_short_name
    LIMIT 30
`);

app.get("/linhas", (req, res) => {
    const termo = String(req.query.busca ?? "").trim();
    if (termo.length < 2) {
        return res.status(400).json({ erro: "Digite pelo menos 2 caracteres" });
    }
  const padrao = `%${termo}%`;
    res.json(consultaBuscaLinhas.all(padrao, padrao));
});



const consultaShapesDaLinha = banco.prepare(`
    SELECT direction_id, shape_id, COUNT(*) AS viagens
    FROM trips
    WHERE route_id = ?
    GROUP BY direction_id, shape_id
    ORDER BY direction_id, viagens DESC
`);

const consultaPontosShape = banco.prepare(`
    SELECT shape_pt_lat AS lat, shape_pt_lon AS lon
    FROM shapes
    WHERE shape_id = ?
    ORDER BY shape_pt_sequence
`);

app.get("/linhas/:id/trajeto", (req, res) => {
    const shapes = consultaShapesDaLinha.all(req.params.id);
    if (shapes.length === 0) {
        return res.status(404).json({ erro: "Linha não encontrada" });
    }

    // uma linha pode ter vários desenhos por direção: fica o mais usado pelas viagens
    const escolhidos = new Map();
    for (const s of shapes) {
        if (!escolhidos.has(s.direction_id)) escolhidos.set(s.direction_id, s.shape_id);
    }

    const trajetos = [...escolhidos]
        .map(([direcao, shapeId]) => ({
            direcao,
            pontos: consultaPontosShape.all(shapeId).map((p) => [p.lat, p.lon]),
        }))
        .filter((t) => t.pontos.length > 0);

    if (trajetos.length === 0) {
        return res.status(404).json({ erro: "Esta linha não tem trajeto cadastrado" });
    }

    res.json({ trajetos });
});













app.listen(PORTA, () => {
    console.log(`API rodando em http://localhost:${PORTA}`);
});
