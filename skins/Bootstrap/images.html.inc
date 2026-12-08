#set $image_items = $StationInfo.Images.get('image_items', [])
#if $image_items
<div class="row $global_station_info_classes">
    #set $carouselStyle = ''
    #if $StationInfo.Images.get('carouselStyle', 'light').lower() == 'dark'
    #set $carouselStyle = 'carousel-dark'
    #end if
    <div id="imageCarousel" class="carousel slide p-3 $carouselStyle" data-bs-ride="carousel">
    #if $StationInfo.Images.get('carouselIndicators','true').lower() == 'true'
    <div class="carousel-indicators">
        #set $imageCount = 0
        #for $image_item_key in $image_items
        #set $itemActive = $imageCount == 0 and 'active' or ''
        #set $image_item = $StationInfo.Images[$image_item_key]
        <button type="button" data-bs-target="#imageCarousel" data-bs-slide-to="$imageCount"
          class="$itemActive" aria-current="true" aria-label="$image_item.get('imageCaptionHeading', '')">
        </button>
        #set $imageCount += 1
        #end for
    </div>
    #end if
    <div class="carousel-inner">
        #set $imageCount = 0
        #for $image_item_key in $image_items
        #set $itemActive = $imageCount == 0 and 'active' or ''
        #set $image_item = $StationInfo.Images[$image_item_key]
        <div class="carousel-item $itemActive">
            #set $imagePadding = $image_item.get('imagePadding', '0')
            #set $imageReload = $image_item.get('imageReload', '0')
            #set $linkTarget = $image_item.get('linkTarget', '_self')
            #if $image_item.get('useLightbox', 'true').lower() == 'true'
            <button type="button" class="d-block w-100 border-0 bg-transparent p-0"
              data-bs-toggle="modal" data-bs-target="#imageCarousel-$imageCount-Modal"
              aria-label="Open $image_item.get('imageCaptionHeading', '')">
                <img src="$image_item.imageUrl" class="d-block w-100"
                  alt=""
                  data-image-refresh-ms="$imageReload * 1000 * 60"
                  style="padding-top: $imagePadding; padding-bottom: $imagePadding;">
            </button>
            #else
            <a href="$image_item.get('imageLink', $image_item.imageUrl)" target="$linkTarget"
              aria-label="$image_item.get('imageCaptionHeading', '')"><img src="$image_item.imageUrl" class="d-block w-100"
              alt=""
              data-image-refresh-ms="$imageReload * 1000 * 60"
              style="padding-top: $imagePadding; padding-bottom: $imagePadding;"></a>
            #end if
            #if $StationInfo.Images.get('carouselCaptions', 'true').lower() == 'true'
            <div class="carousel-caption d-none d-md-block rounded-3" style="cursor: pointer;">
                <h5>$image_item.get('imageCaptionHeading', '')</h5>
                <p>$image_item.get('imageCaptionText', '')</p>
            </div>
            #end if
        </div>
        #set $imageCount += 1
        #end for
    </div>
    #if $StationInfo.Images.get('carouselNextPrevButtons', 'true').lower() == 'true'
    <button class="carousel-control-prev" type="button" data-bs-target="#imageCarousel" data-bs-slide="prev">
        <span class="carousel-control-prev-icon" aria-hidden="true"></span>
        <span class="visually-hidden">Previous</span>
    </button>
    <button class="carousel-control-next" type="button" data-bs-target="#imageCarousel" data-bs-slide="next">
        <span class="carousel-control-next-icon" aria-hidden="true"></span>
        <span class="visually-hidden">Next</span>
    </button>
    #end if
    </div>
</div>
#set $imageCount = 0
#for $image_item_key in $image_items
#set $image_item = $StationInfo.Images[$image_item_key]
#if $image_item.get('useLightbox', 'true').lower() == 'true'
<div class="modal fade" id="imageCarousel-$imageCount-Modal" tabindex="-1" aria-modal="true">
    <div class="modal-dialog modal-fullscreen-$image_item.get('lightboxFullScreen', 'lg-down')
      modal-$image_item.get('lightboxSize', 'lg')">
        <div class="modal-content">
            <div class="modal-header">
                <h5 class="modal-title">$image_item.get('imageCaptionHeading', '')</h5>
                <button type="button" class="btn-close" data-bs-dismiss="modal"
                        aria-label="Close"></button>
            </div>
            <div class="modal-body">
                #if $image_item.get('lightboxStyle') == 'video'
                <div class="d-flex justify-content-center">
                    <div class="ratio ratio-$image_item.get('lightboxVideoAspect', '4x3')">
                        <video id="imageCarousel-$imageCount-ModalVideo" controls >
                        </video>
                    </div>
                </div>
                #else
                <img src="$image_item.imageUrl" alt="" class="mw-100">
                #end if
            </div>
            <div class="modal-footer"></div>
        </div>
    </div>
</div>
#if $image_item.get('lightboxStyle') == 'video'
<script>
document.getElementById('imageCarousel-$imageCount-Modal').addEventListener('shown.bs.modal', function () {
    var video= document.getElementById('imageCarousel-${imageCount}-ModalVideo');
    video.load();
    fetchVideoAndPlay(video, '$image_item.imageLink');
})
</script>
#end if
#end if
#set $imageCount += 1
#end for
#end if
<script language='javascript'>
 function imageRefresh(img, timeout) {
    if (timeout > 0) {
        setTimeout(function() {
            img.src = img.src+'';
        }, timeout);
    }
  }

  document.querySelectorAll('[data-image-refresh-ms]').forEach(function (img) {
    var timeout = parseInt(img.dataset.imageRefreshMs, 10) || 0;
    img.addEventListener('load', function () {
      imageRefresh(img, timeout);
    });
    if (img.complete) {
      imageRefresh(img, timeout);
    }
  });

  function fetchVideoAndPlay(video, url) {
    fetch(url)
    .then(response => response.blob())
    .then(blob => {
        video.src = URL.createObjectURL(blob);
        return video.play();
    })
    .then(_ => {
        // Video playback started ;
    })
    .catch(e => {
        // Video playback failed ;
    })
  }
</script>
