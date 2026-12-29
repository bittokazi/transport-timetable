package com.bittokazi.watch.navigator.app.transport.services

import com.bittokazi.watch.navigator.clients.maps.GoogleMapsStaticClient
import com.bittokazi.watch.navigator.clients.transit.TransitClient
import com.bittokazi.watch.navigator.clients.transit.TransitClientErrorCode
import com.bittokazi.watch.navigator.clients.transit.TransitTimeParser
import com.bittokazi.watch.navigator.persistence.entity.CallResult
import com.bittokazi.watch.navigator.persistence.entity.Itinerary
import com.bittokazi.watch.navigator.persistence.entity.Leg
import com.bittokazi.watch.navigator.persistence.entity.LegPlace
import com.bittokazi.watch.navigator.persistence.entity.LegTime
import com.bittokazi.watch.navigator.persistence.entity.MotisItineraryResponse
import com.bittokazi.watch.navigator.persistence.entity.PlaceRequest
import com.bittokazi.watch.navigator.persistence.entity.PlaceResponse
import com.bittokazi.watch.navigator.persistence.entity.Plan
import com.bittokazi.watch.navigator.persistence.entity.PlanData
import com.bittokazi.watch.navigator.persistence.entity.PlanResponse
import com.bittokazi.watch.navigator.persistence.entity.Route
import com.bittokazi.watch.navigator.persistence.entity.StopCall
import com.bittokazi.watch.navigator.persistence.entity.StopInfo
import kotlinx.serialization.json.Json
import org.slf4j.Logger
import org.slf4j.LoggerFactory
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.time.Duration

interface TransportService {
    suspend fun search(query: String): CallResult<List<PlaceResponse>, TransportServiceError>

    suspend fun plan(
        from: String,
        to: String,
        time: String?,
        arriveBy: String?,
        direction: String? = null,
        includeIntermediateStops: Boolean = false,
    ): CallResult<PlanResponse, TransportServiceError>

    suspend fun getStaticMap(queryString: String): CallResult<ByteArray, TransportServiceError>
}

class DefaultTransportService(
    val transitClient: TransitClient,
    val googleMapsClient: GoogleMapsStaticClient,
) : TransportService {
    val log: Logger = LoggerFactory.getLogger(javaClass)

    private val placeJson = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    init {
        log.info("[TransportService] -> init")
    }

    override suspend fun search(query: String): CallResult<List<PlaceResponse>, TransportServiceError> {
        return when (val result = transitClient.search(query)) {
            is CallResult.Success -> CallResult.Success(result.outcome)
            is CallResult.Failure -> {
                log.error("Search failed: ${result.errorCode}")
                CallResult.Failure(TransportServiceError.SEARCH_FAILED)
            }
        }
    }

    override suspend fun plan(
        from: String,
        to: String,
        time: String?,
        arriveBy: String?,
        direction: String?,
        includeIntermediateStops: Boolean,
    ): CallResult<PlanResponse, TransportServiceError> {
        return try {
            val effectiveTime = computeTimeWindowAnchor(time = time, direction = direction)

            log.info(
                "Planning from={} to={} direction={} anchorTime={} arriveBy=false stops={}",
                from,
                to,
                direction ?: "initial",
                effectiveTime,
                includeIntermediateStops,
            )

            val resolvedFrom = resolvePlaceWithFallback(from)
            val resolvedTo = resolvePlaceWithFallback(to)

            var result = transitClient.plan(
                fromPlace = resolvedFrom.primary,
                toPlace = resolvedTo.primary,
                numItineraries = 5,
                time = effectiveTime,
                arriveBy = "false",
            )

            val canRetryWithCoords =
                result is CallResult.Failure &&
                        result.errorCode == TransitClientErrorCode.INVALID_LOCATION &&
                        (resolvedFrom.coordFallback != null || resolvedTo.coordFallback != null)

            if (canRetryWithCoords) {
                val fallbackFrom = resolvedFrom.coordFallback ?: resolvedFrom.primary
                val fallbackTo = resolvedTo.coordFallback ?: resolvedTo.primary

                log.warn(
                    "Retrying plan with coordinates after 404 (from={}->{}, to={}->{})",
                    resolvedFrom.primary,
                    fallbackFrom,
                    resolvedTo.primary,
                    fallbackTo,
                )

                result = transitClient.plan(
                    fromPlace = fallbackFrom,
                    toPlace = fallbackTo,
                    numItineraries = 5,
                    time = effectiveTime,
                    arriveBy = "false",
                )
            }

            when (result) {
                is CallResult.Success -> {
                    val mapped = mapMotisResponseToOTP(
                        response = result.outcome,
                        includeIntermediateStops = includeIntermediateStops,
                    )
                    CallResult.Success(deduplicateItineraries(mapped))
                }
                is CallResult.Failure -> {
                    log.error("Plan failed: ${result.errorCode}")
                    when (result.errorCode) {
                        TransitClientErrorCode.INVALID_LOCATION ->
                            CallResult.Failure(TransportServiceError.LOCATION_NOT_FOUND)
                        else ->
                            CallResult.Failure(TransportServiceError.PLAN_FAILED)
                    }
                }
            }
        } catch (e: Exception) {
            log.error("Plan error:", e)
            CallResult.Failure(TransportServiceError.PLAN_FAILED, cause = e)
        }
    }

    private fun computeTimeWindowAnchor(time: String?, direction: String?): String? {
        val baseInstant = TransitTimeParser.parseToInstant(time) ?: return time?.trim()?.takeIf { it.isNotEmpty() }

        return when (direction?.trim()?.lowercase()) {
            "next", "later" -> baseInstant.plusSeconds(60).toString()
            "prev", "previous", "earlier" -> baseInstant.minus(Duration.ofMinutes(30)).toString()
            else -> baseInstant.toString()
        }
    }

    private fun deduplicateItineraries(response: PlanResponse): PlanResponse {
        val seen = HashSet<String>()
        val unique = response.data.plan.itineraries.filter { itinerary ->
            val key = buildString {
                append(itinerary.start ?: "")
                append('|')
                append(itinerary.end ?: "")
                append('|')
                append(
                    itinerary.legs.joinToString(",") { leg ->
                        "${leg.mode}:${leg.route?.shortName ?: ""}:${leg.tripId ?: ""}"
                    },
                )
            }
            seen.add(key)
        }

        return response.copy(
            data = response.data.copy(
                plan = response.data.plan.copy(
                    itineraries = unique,
                ),
            ),
        )
    }

    override suspend fun getStaticMap(queryString: String): CallResult<ByteArray, TransportServiceError> {
        return when (val result = googleMapsClient.getStaticMap(queryString)) {
            is CallResult.Success -> CallResult.Success(result.outcome)
            is CallResult.Failure -> {
                log.error("Map proxy failed: ${result.errorCode}")
                CallResult.Failure(TransportServiceError.MAP_FAILED)
            }
        }
    }

    private data class ResolvedPlace(
        val primary: String,
        val coordFallback: String?,
    )

    private fun resolvePlaceWithFallback(placeParam: String): ResolvedPlace {
        val trimmed = placeParam.trim()
        if (trimmed.isEmpty()) return ResolvedPlace(trimmed, null)

        val candidates = buildList {
            add(trimmed)
            decodeOnce(trimmed)?.let { once ->
                if (once != trimmed) add(once)
                decodeOnce(once)?.let { twice ->
                    if (twice != once) add(twice)
                }
            }
        }

        for (candidate in candidates) {
            val jsonCandidate = candidate.trim()
            if (jsonCandidate.startsWith("{") && jsonCandidate.endsWith("}")) {
                try {
                    val parsed = placeJson.decodeFromString<PlaceRequest>(jsonCandidate)
                    val coord = if (
                        parsed.lat != null && parsed.lon != null &&
                        parsed.lat.isFinite() && parsed.lon.isFinite()
                    ) {
                        "${parsed.lat},${parsed.lon}"
                    } else {
                        null
                    }
                    val id = parsed.id?.trim()?.takeIf { it.isNotEmpty() }

                    if (id != null) {
                        return ResolvedPlace(primary = id, coordFallback = coord)
                    }
                    if (coord != null) {
                        return ResolvedPlace(primary = coord, coordFallback = null)
                    }
                } catch (e: Exception) {
                    log.debug("Failed to parse place JSON '{}': {}", jsonCandidate, e.message)
                }
            }
        }

        return ResolvedPlace(primary = candidates.last(), coordFallback = null)
    }

    private fun decodeOnce(value: String): String? {
        if (!value.contains('%')) return value
        return try {
            URLDecoder.decode(value, StandardCharsets.UTF_8.name())
        } catch (_: Exception) {
            null
        }
    }

    private fun mapMotisResponseToOTP(
        response: MotisItineraryResponse,
        includeIntermediateStops: Boolean,
    ): PlanResponse {
        val itineraries =
            response.itineraries?.map { motisIt ->
                Itinerary(
                    start = motisIt.startTime,
                    end = motisIt.endTime,
                    durationSeconds = motisIt.duration,
                    transfers = motisIt.transfers,
                    legs = (motisIt.legs ?: emptyList()).map { leg ->
                        val startEpoch =
                            parseEpochMilli(leg.scheduledStartTime)
                                ?: parseEpochMilli(leg.startTime)
                        val endEpoch =
                            parseEpochMilli(leg.scheduledEndTime)
                                ?: parseEpochMilli(leg.endTime)

                        val intermediateStops = if (includeIntermediateStops) {
                            leg.intermediateStops?.map { stop ->
                                StopCall(
                                    name = stop.name,
                                    stopId = stop.stopId,
                                    arrival = stop.arrival,
                                    scheduledArrival = stop.scheduledArrival,
                                    departure = stop.departure,
                                    scheduledDeparture = stop.scheduledDeparture,
                                    track = stop.track,
                                    scheduledTrack = stop.scheduledTrack,
                                )
                            }
                        } else {
                            null
                        }

                        Leg(
                            mode = leg.mode.uppercase(),
                            start = LegTime(
                                scheduledTime = startEpoch,
                                realTime = leg.startTime,
                                scheduled = leg.scheduledStartTime,
                            ),
                            end = LegTime(
                                scheduledTime = endEpoch,
                                realTime = leg.endTime,
                                scheduled = leg.scheduledEndTime,
                            ),
                            from = LegPlace(
                                name = leg.from?.name,
                                stop = leg.from?.stopId?.let { StopInfo(code = it, stopId = it) },
                                lat = leg.from?.lat,
                                lon = leg.from?.lon,
                                track = leg.from?.track,
                                scheduledTrack = leg.from?.scheduledTrack,
                            ),
                            to = LegPlace(
                                name = leg.to?.name,
                                stop = leg.to?.stopId?.let { StopInfo(code = it, stopId = it) },
                                lat = leg.to?.lat,
                                lon = leg.to?.lon,
                                track = leg.to?.track,
                                scheduledTrack = leg.to?.scheduledTrack,
                            ),
                            headsign = leg.headsign,
                            route = Route(
                                shortName = leg.routeShortName,
                                longName = leg.routeLongName ?: "",
                                agencyName = leg.agencyName,
                            ),
                            distance = leg.distance,
                            realTime = leg.realTime,
                            cancelled = leg.cancelled,
                            tripId = leg.tripId,
                            intermediateStops = intermediateStops,
                        )
                    },
                )
            } ?: emptyList()

        return PlanResponse(
            data = PlanData(
                plan = Plan(
                    itineraries = itineraries,
                ),
            ),
        )
    }

    private fun parseEpochMilli(isoString: String?): Long? =
        TransitTimeParser.parseToInstant(isoString)?.toEpochMilli()
}

enum class TransportServiceError {
    SEARCH_FAILED,
    PLAN_FAILED,
    MAP_FAILED,
    LOCATION_NOT_FOUND,
}
