/* ── the page ──────────────────────────────────────────────── */
/**
 * Connections: where enquiries come from.
 *
 * One card per channel, and each card answers the same four questions in the
 * same place - is it on, is it keyed, what address does the sender post to, and
 * what did it last bring. That is the whole page: a hub of equal cards reads as
 * a list to scan, where a page of forms reads as a page to work through.
 *
 * The address is the load-bearing element, so it is the widest thing on the
 * card and it copies with one click. Everything needed to finish the job beside
 * it is a second line, not a paragraph.
 */
const PLUG_ICONS = {"airtable": ["18BFFF", "M11.992 1.966c-.434 0-.87.086-1.28.257L1.779 5.917c-.503.208-.49.908.012 1.116l8.982 3.558a3.266 3.266 0 0 0 2.454 0l8.982-3.558c.503-.196.503-.908.012-1.116l-8.957-3.694a3.255 3.255 0 0 0-1.272-.257zM23.4 8.056a.589.589 0 0 0-.222.045l-10.012 3.877a.612.612 0 0 0-.38.564v8.896a.6.6 0 0 0 .821.552L23.62 18.1a.583.583 0 0 0 .38-.551V8.653a.6.6 0 0 0-.6-.596zM.676 8.095a.644.644 0 0 0-.48.19C.086 8.396 0 8.53 0 8.69v8.355c0 .442.515.737.908.54l6.27-3.006.307-.147 2.969-1.436c.466-.22.43-.908-.061-1.092L.883 8.138a.57.57 0 0 0-.207-.044z"], "anthropic": ["191919", "M17.3041 3.541h-3.6718l6.696 16.918H24Zm-10.6082 0L0 20.459h3.7442l1.3693-3.5527h7.0052l1.3693 3.5528h3.7442L10.5363 3.5409Zm-.3712 10.2232 2.2914-5.9456 2.2914 5.9456Z"], "atlassian": ["0052CC", "M7.12 11.084a.683.683 0 00-1.16.126L.075 22.974a.703.703 0 00.63 1.018h8.19a.678.678 0 00.63-.39c1.767-3.65.696-9.203-2.406-12.52zM11.434.386a15.515 15.515 0 00-.906 15.317l3.95 7.9a.703.703 0 00.628.388h8.19a.703.703 0 00.63-1.017L12.63.38a.664.664 0 00-1.196.006z"], "bitbucket": ["0052CC", "M.778 1.213a.768.768 0 00-.768.892l3.263 19.81c.084.5.515.868 1.022.873H19.95a.772.772 0 00.77-.646l3.27-20.03a.768.768 0 00-.768-.891zM14.52 15.53H9.522L8.17 8.466h7.561z"], "cloudflare": ["F38020", "M16.5088 16.8447c.1475-.5068.0908-.9707-.1553-1.3154-.2246-.3164-.6045-.499-1.0615-.5205l-8.6592-.1123a.1559.1559 0 0 1-.1333-.0713c-.0283-.042-.0351-.0986-.021-.1553.0278-.084.1123-.1484.2036-.1562l8.7359-.1123c1.0351-.0489 2.1601-.8868 2.5537-1.9136l.499-1.3013c.0215-.0561.0293-.1128.0147-.168-.5625-2.5463-2.835-4.4453-5.5499-4.4453-2.5039 0-4.6284 1.6177-5.3876 3.8614-.4927-.3658-1.1187-.5625-1.794-.499-1.2026.119-2.1665 1.083-2.2861 2.2856-.0283.31-.0069.6128.0635.894C1.5683 13.171 0 14.7754 0 16.752c0 .1748.0142.3515.0352.5273.0141.083.0844.1475.1689.1475h15.9814c.0909 0 .1758-.0645.2032-.1553l.12-.4268zm2.7568-5.5634c-.0771 0-.1611 0-.2383.0112-.0566 0-.1054.0415-.127.0976l-.3378 1.1744c-.1475.5068-.0918.9707.1543 1.3164.2256.3164.6055.498 1.0625.5195l1.8437.1133c.0557 0 .1055.0263.1329.0703.0283.043.0351.1074.0214.1562-.0283.084-.1132.1485-.204.1553l-1.921.1123c-1.041.0488-2.1582.8867-2.5527 1.914l-.1406.3585c-.0283.0713.0215.1416.0986.1416h6.5977c.0771 0 .1474-.0489.169-.126.1122-.4082.1757-.837.1757-1.2803 0-2.6025-2.125-4.727-4.7344-4.727"], "digitalocean": ["0080FF", "M12.04 0C5.408-.02.005 5.37.005 11.992h4.638c0-4.923 4.882-8.731 10.064-6.855a6.95 6.95 0 014.147 4.148c1.889 5.177-1.924 10.055-6.84 10.064v-4.61H7.391v4.623h4.61V24c7.86 0 13.967-7.588 11.397-15.83-1.115-3.59-3.985-6.446-7.575-7.575A12.8 12.8 0 0012.039 0zM7.39 19.362H3.828v3.564H7.39zm-3.563 0v-2.978H.85v2.978z"], "discord": ["5865F2", "M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z"], "docker": ["6172FF", "M20.5 5A2.5 2.5 0 0 0 18 7.5 2.5 2.5 0 0 0 15.5 5H12v2a3 3 0 0 0 3 3h1.5v1.5H15A4.5 4.5 0 0 1 10.5 7V5H4a4 4 0 0 0-4 4v6a4 4 0 0 0 4 4h11a4 4 0 0 0 4-4v-5h2a3 3 0 0 0 3-3V5Z"], "dropbox": ["0061FF", "M6 1.807L0 5.629l6 3.822 6.001-3.822L6 1.807zM18 1.807l-6 3.822 6 3.822 6-3.822-6-3.822zM0 13.274l6 3.822 6.001-3.822L6 9.452l-6 3.822zM18 9.452l-6 3.822 6 3.822 6-3.822-6-3.822zM6 18.371l6.001 3.822 6-3.822-6-3.822L6 18.371z"], "figma": ["F24E1E", "M15.852 8.981h-4.588V0h4.588c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.491-4.49 4.491zM12.735 7.51h3.117c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-3.117V7.51zm0 1.471H8.148c-2.476 0-4.49-2.014-4.49-4.49S5.672 0 8.148 0h4.588v8.981zm-4.587-7.51c-1.665 0-3.019 1.355-3.019 3.019s1.354 3.02 3.019 3.02h3.117V1.471H8.148zm4.587 15.019H8.148c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h4.588v8.98zM8.148 8.981c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h3.117V8.981H8.148zM8.172 24c-2.489 0-4.515-2.014-4.515-4.49s2.014-4.49 4.49-4.49h4.588v4.441c0 2.503-2.047 4.539-4.563 4.539zm-.024-7.51a3.023 3.023 0 0 0-3.019 3.019c0 1.665 1.365 3.019 3.044 3.019 1.705 0 3.093-1.376 3.093-3.068v-2.97H8.148zm7.704 0h-.098c-2.476 0-4.49-2.014-4.49-4.49s2.014-4.49 4.49-4.49h.098c2.476 0 4.49 2.014 4.49 4.49s-2.014 4.49-4.49 4.49zm-.097-7.509c-1.665 0-3.019 1.355-3.019 3.019s1.355 3.019 3.019 3.019h.098c1.665 0 3.019-1.355 3.019-3.019s-1.355-3.019-3.019-3.019h-.098z"], "flydotio": ["24175B", "M11.987 0c-2.45-.01-5.002.925-6.541 2.897-1.17 1.502-1.664 3.474-1.49 5.356.29 2.112 1.476 3.96 2.676 5.672a41.5 41.5 0 0 0 4.216 4.831c-1.063.832-1.943 2.286-1.357 3.644.821 2.32 4.665 2.05 5.122-.372.39-1.288-.694-2.533-1.428-3.309 2.388-2.431 4.706-5.036 6.17-8.145.595-1.32.902-2.802.614-4.24-.28-2.341-1.823-4.473-3.967-5.46C14.76.266 13.364.016 11.987 0m-.236 1.577v15.534C9.881 13.483 7.724 9.266 8.73 5.069c.35-1.539 1.253-3.309 3.02-3.492m1.996.04c1.534.357 3.031 1.096 3.906 2.48 1.3 1.93 1.318 4.55.1 6.521-1.268 2.395-3.06 4.463-4.916 6.415 1.472-2.974 3.074-6.106 3.182-9.5-.043-2.08-.438-4.612-2.272-5.916M11.97 20.103c.848.342 1.597 1.983.153 2.173-.664.15-1.367-.599-.995-1.222.213-.355.488-.73.842-.95"], "gemini": ["8E75B2", "M11.04 19.32Q12 21.51 12 24q0-2.49.93-4.68.96-2.19 2.58-3.81t3.81-2.55Q21.51 12 24 12q-2.49 0-4.68-.93a12.3 12.3 0 0 1-3.81-2.58 12.3 12.3 0 0 1-2.58-3.81Q12 2.49 12 0q0 2.49-.96 4.68-.93 2.19-2.55 3.81a12.3 12.3 0 0 1-3.81 2.58Q2.49 12 0 12q2.49 0 4.68.96 2.19.93 3.81 2.55t2.55 3.81"], "github": ["181717", "M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12"], "gitlab": ["FC6D26", "m23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z"], "gmail": ["EA4335", "M24 5.457v13.909c0 .904-.732 1.636-1.636 1.636h-3.819V11.73L12 16.64l-6.545-4.91v9.273H1.636A1.636 1.636 0 0 1 0 19.366V5.457c0-2.023 2.309-3.178 3.927-1.964L5.455 4.64 12 9.548l6.545-4.91 1.528-1.145C21.69 2.28 24 3.434 24 5.457z"], "googledrive": ["4285F4", "M12.01 1.485c-2.082 0-3.754.02-3.743.047.01.02 1.708 3.001 3.774 6.62l3.76 6.574h3.76c2.081 0 3.753-.02 3.742-.047-.005-.02-1.708-3.001-3.775-6.62l-3.76-6.574zm-4.76 1.73a789.828 789.861 0 0 0-3.63 6.319L0 15.868l1.89 3.298 1.885 3.297 3.62-6.335 3.618-6.33-1.88-3.287C8.1 4.704 7.255 3.22 7.25 3.214zm2.259 12.653-.203.348c-.114.198-.96 1.672-1.88 3.287a423.93 423.948 0 0 1-1.698 2.97c-.01.026 3.24.042 7.222.042h7.244l1.796-3.157c.992-1.734 1.85-3.23 1.906-3.323l.104-.167h-7.249z"], "heroku": ["430098", "M20.61 0H3.39C2.189 0 1.23.96 1.23 2.16v19.681c0 1.198.959 2.159 2.16 2.159h17.22c1.2 0 2.159-.961 2.159-2.159V2.16C22.77.96 21.811 0 20.61 0zm.96 21.841c0 .539-.421.96-.96.96H3.39c-.54 0-.96-.421-.96-.96V2.16c0-.54.42-.961.96-.961h17.22c.539 0 .96.421.96.961v19.681zM6.63 20.399L9.33 18l-2.7-2.4v4.799zm9.72-9.719c-.479-.48-1.379-1.08-2.879-1.08-1.621 0-3.301.421-4.5.84V3.6h-2.4v10.38l1.68-.78s2.76-1.26 5.16-1.26c1.2 0 1.5.66 1.5 1.26v7.2h2.4v-7.2c.059-.179.059-1.501-.961-2.52zM13.17 7.5h2.4c1.08-1.26 1.62-2.521 1.8-3.9h-2.399c-.241 1.379-.841 2.64-1.801 3.9z"], "hubspot": ["FF7A59", "M18.164 7.93V5.084a2.198 2.198 0 001.267-1.978v-.067A2.2 2.2 0 0017.238.845h-.067a2.2 2.2 0 00-2.193 2.193v.067a2.196 2.196 0 001.252 1.973l.013.006v2.852a6.22 6.22 0 00-2.969 1.31l.012-.01-7.828-6.095A2.497 2.497 0 104.3 4.656l-.012.006 7.697 5.991a6.176 6.176 0 00-1.038 3.446c0 1.343.425 2.588 1.147 3.607l-.013-.02-2.342 2.343a1.968 1.968 0 00-.58-.095h-.002a2.033 2.033 0 102.033 2.033 1.978 1.978 0 00-.1-.595l.005.014 2.317-2.317a6.247 6.247 0 104.782-11.134l-.036-.005zm-.964 9.378a3.206 3.206 0 113.215-3.207v.002a3.206 3.206 0 01-3.207 3.207z"], "linear": ["5E6AD2", "M2.886 4.18A11.982 11.982 0 0 1 11.99 0C18.624 0 24 5.376 24 12.009c0 3.64-1.62 6.903-4.18 9.105L2.887 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z"], "microsoftoutlook": ["0078D4", "M7.88 12.04q0 .45-.11.87-.1.41-.33.74-.22.33-.58.52-.37.2-.87.2t-.85-.2q-.35-.21-.57-.55-.22-.33-.33-.75-.1-.42-.1-.86t.1-.87q.1-.43.34-.76.22-.34.59-.54.36-.2.87-.2t.86.2q.35.21.57.55.22.34.31.77.1.43.1.88zM24 12v9.38q0 .46-.33.8-.33.32-.8.32H7.13q-.46 0-.8-.33-.32-.33-.32-.8V18H1q-.41 0-.7-.3-.3-.29-.3-.7V7q0-.41.3-.7Q.58 6 1 6h6.5V2.55q0-.44.3-.75.3-.3.75-.3h12.9q.44 0 .75.3.3.3.3.75V10.85l1.24.72h.01q.1.07.18.18.07.12.07.25zm-6-8.25v3h3v-3zm0 4.5v3h3v-3zm0 4.5v1.83l3.05-1.83zm-5.25-9v3h3.75v-3zm0 4.5v3h3.75v-3zm0 4.5v2.03l2.41 1.5 1.34-.8v-2.73zM9 3.75V6h2l.13.01.12.04v-2.3zM5.98 15.98q.9 0 1.6-.3.7-.32 1.19-.86.48-.55.73-1.28.25-.74.25-1.61 0-.83-.25-1.55-.24-.71-.71-1.24t-1.15-.83q-.68-.3-1.55-.3-.92 0-1.64.3-.71.3-1.2.85-.5.54-.75 1.3-.25.74-.25 1.63 0 .85.26 1.56.26.72.74 1.23.48.52 1.17.81.69.3 1.56.3zM7.5 21h12.39L12 16.08V17q0 .41-.3.7-.29.3-.7.3H7.5zm15-.13v-7.24l-5.9 3.54Z"], "microsoftteams": ["6264A7", "M20.625 8.127q-.55 0-1.025-.205-.475-.205-.832-.563-.358-.357-.563-.832Q18 6.053 18 5.502q0-.54.205-1.02t.563-.837q.357-.358.832-.563.474-.205 1.025-.205.54 0 1.02.205t.837.563q.358.357.563.837.205.48.205 1.02 0 .55-.205 1.025-.205.475-.563.832-.357.358-.837.563-.48.205-1.02.205zm0-3.75q-.469 0-.797.328-.328.328-.328.797 0 .469.328.797.328.328.797.328.469 0 .797-.328.328-.328.328-.797 0-.469-.328-.797-.328-.328-.797-.328zM24 10.002v5.578q0 .774-.293 1.46-.293.685-.803 1.194-.51.51-1.195.803-.686.293-1.459.293-.445 0-.908-.105-.463-.106-.85-.329-.293.95-.855 1.729-.563.78-1.319 1.336-.756.557-1.67.861-.914.305-1.898.305-1.148 0-2.162-.398-1.014-.399-1.805-1.102-.79-.703-1.312-1.664t-.674-2.086h-5.8q-.411 0-.704-.293T0 16.881V6.873q0-.41.293-.703t.703-.293h8.59q-.34-.715-.34-1.5 0-.727.275-1.365.276-.639.75-1.114.475-.474 1.114-.75.638-.275 1.365-.275t1.365.275q.639.276 1.114.75.474.475.75 1.114.275.638.275 1.365t-.275 1.365q-.276.639-.75 1.113-.475.475-1.114.75-.638.276-1.365.276-.188 0-.375-.024-.188-.023-.375-.058v1.078h10.875q.469 0 .797.328.328.328.328.797zM12.75 2.373q-.41 0-.78.158-.368.158-.638.434-.27.275-.428.639-.158.363-.158.773 0 .41.158.78.159.368.428.638.27.27.639.428.369.158.779.158.41 0 .773-.158.364-.159.64-.428.274-.27.433-.639.158-.369.158-.779 0-.41-.158-.773-.159-.364-.434-.64-.275-.275-.639-.433-.363-.158-.773-.158zM6.937 9.814h2.25V7.94H2.814v1.875h2.25v6h1.875zm10.313 7.313v-6.75H12v6.504q0 .41-.293.703t-.703.293H8.309q.152.809.556 1.5.405.691.985 1.19.58.497 1.318.779.738.281 1.582.281.926 0 1.746-.352.82-.351 1.436-.966.615-.616.966-1.43.352-.815.352-1.752zm5.25-1.547v-5.203h-3.75v6.855q.305.305.691.452.387.146.809.146.469 0 .879-.176.41-.175.715-.48.304-.305.48-.715t.176-.879Z"], "netlify": ["000000", "m9.793 12.405 10.299 3.13c.347.106.561.053.775-.161l2.943-2.916a.616.616 0 0 0 0-.91l-2.943-2.915c-.214-.214-.428-.268-.776-.161l-10.298 3.13c-.428.133-.428.668 0 .802m-1.846 1.391L7.92 19.36c0 .562.107.855.374 1.123l3.29 3.316c.268.268.589.268.83 0l2.835-2.835c.268-.267.268-.562 0-.83l-6.607-6.606c-.294-.295-.695-.134-.695.267m0-3.585c-.027.402.401.562.696.268l6.607-6.607c.267-.268.267-.589 0-.83L12.415.18c-.24-.24-.562-.24-.83 0l-3.29 3.317c-.267.267-.374.481-.374.83zm-4.092 5.03c-.268.268-.562.268-.83 0L.19 12.405c-.267-.24-.267-.562 0-.83L3.025 8.74c.268-.267.562-.267.83 0l2.835 2.835c.267.268.267.589 0 .83z"], "notion": ["000000", "M4.459 4.208c.746.606 1.026.56 2.428.466l13.215-.793c.28 0 .047-.28-.046-.326L17.86 1.968c-.42-.326-.981-.7-2.055-.607L3.01 2.295c-.466.046-.56.28-.374.466zm.793 3.08v13.904c0 .747.373 1.027 1.214.98l14.523-.84c.841-.046.935-.56.935-1.167V6.354c0-.606-.233-.933-.748-.887l-15.177.887c-.56.047-.747.327-.747.933zm14.337.745c.093.42 0 .84-.42.888l-.7.14v10.264c-.608.327-1.168.514-1.635.514-.748 0-.935-.234-1.495-.933l-4.577-7.186v6.952L12.21 19s0 .84-1.168.84l-3.222.186c-.093-.186 0-.653.327-.746l.84-.233V9.854L7.822 9.76c-.094-.42.14-1.026.793-1.073l3.456-.233 4.764 7.279v-6.44l-1.215-.139c-.093-.514.28-.887.747-.933zM1.936 1.035l13.31-.98c1.634-.14 2.055-.047 3.082.7l4.249 2.986c.7.513.934.653.934 1.213v16.378c0 1.026-.373 1.634-1.68 1.726l-15.458.934c-.98.047-1.448-.093-1.962-.747l-3.129-4.06c-.56-.747-.793-1.306-.793-1.96V2.667c0-.839.374-1.54 1.447-1.632z"], "openai": ["412991", "M22.2819 9.8211a5.9847 5.9847 0 0 0-.5157-4.9108 6.0462 6.0462 0 0 0-6.5098-2.9A6.0651 6.0651 0 0 0 4.9807 4.1818a5.9847 5.9847 0 0 0-3.9977 2.9 6.0462 6.0462 0 0 0 .7427 7.0966 5.98 5.98 0 0 0 .511 4.9107 6.051 6.051 0 0 0 6.5146 2.9001A5.9847 5.9847 0 0 0 13.2599 24a6.0557 6.0557 0 0 0 5.7718-4.2058 5.9894 5.9894 0 0 0 3.9977-2.9001 6.0557 6.0557 0 0 0-.7475-7.0729zm-9.022 12.6081a4.4755 4.4755 0 0 1-2.8764-1.0408l.1419-.0804 4.7783-2.7582a.7948.7948 0 0 0 .3927-.6813v-6.7369l2.02 1.1686a.071.071 0 0 1 .038.052v5.5826a4.504 4.504 0 0 1-4.4945 4.4944zm-9.6607-4.1254a4.4708 4.4708 0 0 1-.5346-3.0137l.142.0852 4.783 2.7582a.7712.7712 0 0 0 .7806 0l5.8428-3.3685v2.3324a.0804.0804 0 0 1-.0332.0615L9.74 19.9502a4.4992 4.4992 0 0 1-6.1408-1.6464zM2.3408 7.8956a4.485 4.485 0 0 1 2.3655-1.9728V11.6a.7664.7664 0 0 0 .3879.6765l5.8144 3.3543-2.0201 1.1685a.0757.0757 0 0 1-.071 0l-4.8303-2.7865A4.504 4.504 0 0 1 2.3408 7.872zm16.5963 3.8558L13.1038 8.364 15.1192 7.2a.0757.0757 0 0 1 .071 0l4.8303 2.7913a4.4944 4.4944 0 0 1-.6765 8.1042v-5.6772a.79.79 0 0 0-.407-.667zm2.0107-3.0231l-.142-.0852-4.7735-2.7818a.7759.7759 0 0 0-.7854 0L9.409 9.2297V6.8974a.0662.0662 0 0 1 .0284-.0615l4.8303-2.7866a4.4992 4.4992 0 0 1 6.6802 4.66zM8.3065 12.863l-2.02-1.1638a.0804.0804 0 0 1-.038-.0567V6.0742a4.4992 4.4992 0 0 1 7.3757-3.4537l-.142.0805L8.704 5.459a.7948.7948 0 0 0-.3927.6813zm1.0976-2.3654l2.602-1.4998 2.6069 1.4998v2.9994l-2.5974 1.4997-2.6067-1.4997Z"], "railway": ["0B0D0E", "M.113 10.27A13.026 13.026 0 000 11.48h18.23c-.064-.125-.15-.237-.235-.347-3.117-4.027-4.793-3.677-7.19-3.78-.8-.034-1.34-.048-4.524-.048-1.704 0-3.555.005-5.358.01-.234.63-.459 1.24-.567 1.737h9.342v1.216H.113v.002zm18.26 2.426H.009c.02.326.05.645.094.961h16.955c.754 0 1.179-.429 1.315-.96zm-17.318 4.28s2.81 6.902 10.93 7.024c4.855 0 9.027-2.883 10.92-7.024H1.056zM11.988 0C7.5 0 3.593 2.466 1.531 6.108l4.75-.005v-.002c3.71 0 3.849.016 4.573.047l.448.016c1.563.052 3.485.22 4.996 1.364.82.621 2.007 1.99 2.712 2.965.654.902.842 1.94.396 2.934-.408.914-1.289 1.458-2.353 1.458H.391s.099.42.249.886h22.748A12.026 12.026 0 0024 12.005C24 5.377 18.621 0 11.988 0z"], "render": ["000000", "M18.263.007c-3.121-.147-5.744 2.109-6.192 5.082-.018.138-.045.272-.067.405-.696 3.703-3.936 6.507-7.827 6.507-1.388 0-2.691-.356-3.825-.979a.2024.2024 0 0 0-.302.178V24H12v-8.999c0-1.656 1.338-3 2.987-3h2.988c3.382 0 6.103-2.817 5.97-6.244-.12-3.084-2.61-5.603-5.682-5.75"], "sentry": ["362D59", "M13.91 2.505c-.873-1.448-2.972-1.448-3.844 0L6.904 7.92a15.478 15.478 0 0 1 8.53 12.811h-2.221A13.301 13.301 0 0 0 5.784 9.814l-2.926 5.06a7.65 7.65 0 0 1 4.435 5.848H2.194a.365.365 0 0 1-.298-.534l1.413-2.402a5.16 5.16 0 0 0-1.614-.913L.296 19.275a2.182 2.182 0 0 0 .812 2.999 2.24 2.24 0 0 0 1.086.288h6.983a9.322 9.322 0 0 0-3.845-8.318l1.11-1.922a11.47 11.47 0 0 1 4.95 10.24h5.915a17.242 17.242 0 0 0-7.885-15.28l2.244-3.845a.37.37 0 0 1 .504-.13c.255.14 9.75 16.708 9.928 16.9a.365.365 0 0 1-.327.543h-2.287c.029.612.029 1.223 0 1.831h2.297a2.206 2.206 0 0 0 1.922-3.31z"], "shopify": ["7AB55C", "M15.337 23.979l7.216-1.561s-2.604-17.613-2.625-17.73c-.018-.116-.114-.192-.211-.192s-1.929-.136-1.929-.136-1.275-1.274-1.439-1.411c-.045-.037-.075-.057-.121-.074l-.914 21.104h.023zM11.71 11.305s-.81-.424-1.774-.424c-1.447 0-1.504.906-1.504 1.141 0 1.232 3.24 1.715 3.24 4.629 0 2.295-1.44 3.76-3.406 3.76-2.354 0-3.54-1.465-3.54-1.465l.646-2.086s1.245 1.066 2.28 1.066c.675 0 .975-.545.975-.932 0-1.619-2.654-1.694-2.654-4.359-.034-2.237 1.571-4.416 4.827-4.416 1.257 0 1.875.361 1.875.361l-.945 2.715-.02.01zM11.17.83c.136 0 .271.038.405.135-.984.465-2.064 1.639-2.508 3.992-.656.213-1.293.405-1.889.578C7.697 3.75 8.951.84 11.17.84V.83zm1.235 2.949v.135c-.754.232-1.583.484-2.394.736.466-1.777 1.333-2.645 2.085-2.971.193.501.309 1.176.309 2.1zm.539-2.234c.694.074 1.141.867 1.429 1.755-.349.114-.735.231-1.158.366v-.252c0-.752-.096-1.371-.271-1.871v.002zm2.992 1.289c-.02 0-.06.021-.078.021s-.289.075-.714.21c-.423-1.233-1.176-2.37-2.508-2.37h-.115C12.135.209 11.669 0 11.265 0 8.159 0 6.675 3.877 6.21 5.846c-1.194.365-2.063.636-2.16.674-.675.213-.694.232-.772.87-.075.462-1.83 14.063-1.83 14.063L15.009 24l.927-21.166z"], "slack": ["4A154B", "M5.042 15.165a2.528 2.528 0 0 1-2.52 2.523A2.528 2.528 0 0 1 0 15.165a2.527 2.527 0 0 1 2.522-2.52h2.52v2.52zM6.313 15.165a2.527 2.527 0 0 1 2.521-2.52 2.527 2.527 0 0 1 2.521 2.52v6.313A2.528 2.528 0 0 1 8.834 24a2.528 2.528 0 0 1-2.521-2.522v-6.313zM8.834 5.042a2.528 2.528 0 0 1-2.521-2.52A2.528 2.528 0 0 1 8.834 0a2.528 2.528 0 0 1 2.521 2.522v2.52H8.834zM8.834 6.313a2.528 2.528 0 0 1 2.521 2.521 2.528 2.528 0 0 1-2.521 2.521H2.522A2.528 2.528 0 0 1 0 8.834a2.528 2.528 0 0 1 2.522-2.521h6.312zM18.956 8.834a2.528 2.528 0 0 1 2.522-2.521A2.528 2.528 0 0 1 24 8.834a2.528 2.528 0 0 1-2.522 2.521h-2.522V8.834zM17.688 8.834a2.528 2.528 0 0 1-2.523 2.521 2.527 2.527 0 0 1-2.52-2.521V2.522A2.527 2.527 0 0 1 15.165 0a2.528 2.528 0 0 1 2.523 2.522v6.312zM15.165 18.956a2.528 2.528 0 0 1 2.523 2.522A2.528 2.528 0 0 1 15.165 24a2.527 2.527 0 0 1-2.52-2.522v-2.522h2.52zM15.165 17.688a2.527 2.527 0 0 1-2.52-2.523 2.526 2.526 0 0 1 2.52-2.52h6.313A2.527 2.527 0 0 1 24 15.165a2.528 2.528 0 0 1-2.522 2.523h-6.313z"], "stripe": ["635BFF", "M13.976 9.15c-2.172-.806-3.356-1.426-3.356-2.409 0-.831.683-1.305 1.901-1.305 2.227 0 4.515.858 6.09 1.631l.89-5.494C18.252.975 15.697 0 12.165 0 9.667 0 7.589.654 6.104 1.872 4.56 3.147 3.757 4.992 3.757 7.218c0 4.039 2.467 5.76 6.476 7.219 2.585.92 3.445 1.574 3.445 2.583 0 .98-.84 1.545-2.354 1.545-1.875 0-4.965-.921-6.99-2.109l-.9 5.555C5.175 22.99 8.385 24 11.714 24c2.641 0 4.843-.624 6.328-1.813 1.664-1.305 2.525-3.236 2.525-5.732 0-4.128-2.524-5.851-6.594-7.305h.003z"], "supabase": ["3FCF8E", "M11.9 1.036c-.015-.986-1.26-1.41-1.874-.637L.764 12.05C-.33 13.427.65 15.455 2.409 15.455h9.579l.113 7.51c.014.985 1.259 1.408 1.873.636l9.262-11.653c1.093-1.375.113-3.403-1.645-3.403h-9.642z"], "telegram": ["26A5E4", "M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"], "vercel": ["000000", "m12 1.608 12 20.784H0Z"], "whatsapp": ["25D366", "M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z"], "zendesk": ["03363D", "M12.914 2.904V16.29L24 2.905H12.914zM0 2.906C0 5.966 2.483 8.45 5.543 8.45s5.542-2.484 5.543-5.544H0zm11.086 4.807L0 21.096h11.086V7.713zm7.37 7.84c-3.063 0-5.542 2.48-5.542 5.543H24c0-3.06-2.48-5.543-5.543-5.543z"], "zoom": ["0B5CFF", "M5.033 14.649H.743a.74.74 0 0 1-.686-.458.74.74 0 0 1 .16-.808L3.19 10.41H1.06A1.06 1.06 0 0 1 0 9.35h3.957c.301 0 .57.18.686.458a.74.74 0 0 1-.161.808L1.51 13.59h2.464c.585 0 1.06.475 1.06 1.06zM24 11.338c0-1.14-.927-2.066-2.066-2.066-.61 0-1.158.265-1.537.686a2.061 2.061 0 0 0-1.536-.686c-1.14 0-2.066.926-2.066 2.066v3.311a1.06 1.06 0 0 0 1.06-1.06v-2.251a1.004 1.004 0 0 1 2.013 0v2.251c0 .586.474 1.06 1.06 1.06v-3.311a1.004 1.004 0 0 1 2.012 0v2.251c0 .586.475 1.06 1.06 1.06zM16.265 12a2.728 2.728 0 1 1-5.457 0 2.728 2.728 0 0 1 5.457 0zm-1.06 0a1.669 1.669 0 1 0-3.338 0 1.669 1.669 0 0 0 3.338 0zm-4.82 0a2.728 2.728 0 1 1-5.458 0 2.728 2.728 0 0 1 5.457 0zm-1.06 0a1.669 1.669 0 1 0-3.338 0 1.669 1.669 0 0 0 3.338 0z"]};

/* Plugins: AI providers and read-only service keys, Atlas-style cards.
   A saved key is never read back - the server answers with the last four
   characters only, and the card flips to its Connected face. Providers
   saved here drive Ask AI without a deploy; other services keep their
   key on the server, ready to be read. */
const PLUG_FEATURED = [
  { slug: 'openai', label: 'OpenAI / ChatGPT', desc: 'Powers Ask AI in this app - the chat, the answers and every action it takes for you.', fields: [{ k: 'model', label: 'Model (optional)', hint: 'gpt-4o-mini' }], keyLabel: 'API key', help: 'Your own key, used only by Ask AI on the server. It is never shown again.', create: 'https://platform.openai.com/api-keys' },
  { slug: 'anthropic', label: 'Anthropic Claude', desc: 'A second brain for Ask AI. Save a Claude key and the assistant can run on it instead.', fields: [{ k: 'model', label: 'Model (optional)', hint: 'claude-sonnet-4-5' }], keyLabel: 'API key', help: 'Anthropic API key. Stored on the server, never shown again.', create: 'https://console.anthropic.com/settings/keys' },
  { slug: 'gemini', label: 'Google Gemini', desc: 'Another provider Ask AI can run on, straight from a Google AI Studio key.', fields: [{ k: 'model', label: 'Model (optional)', hint: 'gemini-2.0-flash' }], keyLabel: 'API key', help: 'Google AI Studio key. Stored on the server, never shown again.', create: 'https://aistudio.google.com/apikey' },
  { slug: 'github', label: 'GitHub', desc: 'Reads commits, open issues and pull requests so the briefing can show what changed since yesterday.', fields: [{ k: 'label', label: 'Repository', hint: 'owner/repo' }], keyLabel: 'Personal access token', help: 'Fine-grained, read-only token. Contents, Issues and Metadata only.', create: 'https://github.com/settings/tokens' },
  { slug: 'cloudflare', label: 'Cloudflare', desc: 'Reads zones, DNS records and deployments for the account you name.', fields: [{ k: 'label', label: 'Account ID', hint: '32-character account ID' }], keyLabel: 'API token', help: 'Read-only template - nothing on your account can be changed.', create: 'https://dash.cloudflare.com/profile/api-tokens' },
  { slug: 'vercel', label: 'Vercel', desc: 'Reads deployments and build status so the briefing knows what shipped and what broke.', fields: [{ k: 'label', label: 'Project', hint: 'team/project' }], keyLabel: 'Access token', help: 'Read-only access token. Deployments and project settings only.', create: 'https://vercel.com/account/tokens' },
  { slug: 'linear', label: 'Linear', desc: 'Reads issues and project updates so the briefing can see what is in flight.', fields: [{ k: 'label', label: 'Team key', hint: 'e.g. ENG' }], keyLabel: 'API key', help: 'Personal API key with read access only.', create: 'https://linear.app/settings/account/security' },
  { slug: 'sentry', label: 'Sentry', desc: 'Reads unresolved errors so the briefing can flag what is actually breaking in production.', fields: [{ k: 'label', label: 'Organisation slug', hint: 'your-org' }], keyLabel: 'Auth token', help: 'Read-only token. Nothing can be changed or resolved with it.', create: 'https://sentry.io/settings/account/api/auth-tokens/' },
];
const PLUG_LIST = [
  { slug: 'gitlab', label: 'GitLab' }, { slug: 'bitbucket', label: 'Bitbucket' },
  { slug: 'netlify', label: 'Netlify' }, { slug: 'railway', label: 'Railway' },
  { slug: 'render', label: 'Render' }, { slug: 'flydotio', label: 'Fly.io' },
  { slug: 'slack', label: 'Slack' }, { slug: 'discord', label: 'Discord' },
  { slug: 'telegram', label: 'Telegram' }, { slug: 'whatsapp', label: 'WhatsApp' },
  { slug: 'gmail', label: 'Gmail' }, { slug: 'microsoftteams', label: 'Microsoft Teams' },
  { slug: 'microsoftoutlook', label: 'Outlook' }, { slug: 'notion', label: 'Notion' },
  { slug: 'airtable', label: 'Airtable' }, { slug: 'stripe', label: 'Stripe' },
  { slug: 'figma', label: 'Figma' }, { slug: 'dropbox', label: 'Dropbox' },
  { slug: 'hubspot', label: 'HubSpot' }, { slug: 'zendesk', label: 'Zendesk' },
  { slug: 'atlassian', label: 'Atlassian' }, { slug: 'shopify', label: 'Shopify' },
  { slug: 'supabase', label: 'Supabase' }, { slug: 'zoom', label: 'Zoom' },
  { slug: 'heroku', label: 'Heroku' }, { slug: 'digitalocean', label: 'DigitalOcean' },
  { slug: 'docker', label: 'Docker' }, { slug: 'googledrive', label: 'Google Drive' },
];

function plugIcon(slug, size) {
  const ic = PLUG_ICONS[slug];
  if (!ic) return icon('grid');
  return `<svg viewBox="0 0 24 24" width="${size || 22}" height="${size || 22}" fill="#${ic[0]}" aria-hidden="true"><path d="${ic[1]}"/></svg>`;
}
function plugTile(slug) {
  const ic = PLUG_ICONS[slug];
  const bg = ic ? ` style="background:#${ic[0]}1f"` : '';
  return `<span class="plug-ico"${bg} aria-hidden="true">${plugIcon(slug, 20)}</span>`;
}
const PLUG_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>';

function plugCard(p, canEdit) {
  const saved = ((S.plugins && S.plugins.keys) || []).find((k) => k.slug === p.slug);
  const head = `<div class="plug-top">${plugTile(p.slug)}<h3>${esc(p.label)}</h3><span class="plug-state ${saved ? 'on' : 'off'}"><i aria-hidden="true"></i>${saved ? 'Connected' : 'Not connected'}</span></div><p class="plug-note">${esc(p.desc)}</p>`;
  if (saved) {
    const named = saved.model || saved.label;
    return `<div class="plug-card" data-plug="${p.slug}">${head}
      <p class="plug-named">${esc(named || 'No project or account named')}</p>
      <p class="plug-saved">${icon('shield')} Key saved. ${esc(p.label)} can read with it, but it is never shown again.</p>
      <div class="plug-remove-row"><span>Remove to stop ${esc(p.label)} reading it.</span>
      ${canEdit ? `<button type="button" class="plug-trash" data-act="plug-remove" data-slug="${p.slug}" aria-label="Remove ${esc(p.label)} connection">${PLUG_TRASH}</button>` : ''}</div>
    </div>`;
  }
  const fields = p.fields.map((f) => `<label class="plug-field"><span>${esc(f.label)}</span>
    <input type="text" data-plug-field="${esc(f.k)}" data-plug="${p.slug}" placeholder="${esc(f.hint || '')}" autocomplete="off" ${canEdit ? '' : 'disabled'} /></label>`).join('');
  return `<div class="plug-card" data-plug="${p.slug}">${head}
    ${fields}
    <label class="plug-field"><span>${esc(p.keyLabel)}</span>
      <span class="conn-pass"><input type="password" data-plug-key="${p.slug}" placeholder="Paste the key" autocomplete="off" ${canEdit ? '' : 'disabled'} /><button type="button" class="conn-eye" data-act="conn-eye" aria-label="Show key">${icon('eye')}</button></span>
    </label>
    <p class="plug-help">${esc(p.help)} <a class="plug-create" href="${esc(p.create)}" target="_blank" rel="noopener">Create one &#8599;</a></p>
    <button type="button" class="plug-save" data-act="plug-save" data-slug="${p.slug}" ${canEdit ? '' : 'disabled'}>&#10003; Save connection</button>
  </div>`;
}

function plugAddCard(canEdit) {
  const keys = (S.plugins && S.plugins.keys) || [];
  const isOn = (slug) => keys.some((k) => k.slug === slug);
  const picked = PLUG_LIST.find((x) => x.slug === S.plugPick);
  const rows = PLUG_LIST.map((s) => `<button type="button" class="plug-row${S.plugPick === s.slug ? ' picked' : ''}" data-act="plug-pick" data-slug="${s.slug}" data-label="${esc(s.label.toLowerCase())}">${plugIcon(s.slug, 16)}<span>${esc(s.label)}</span>${isOn(s.slug) ? '<span class="plug-row-on">Connected</span>' : ''}</button>`).join('');
  return `<div class="plug-card plug-add">
    <div class="plug-add-head"><h3>Add a plugin</h3><span class="plug-more">${PLUG_LIST.length} MORE SERVICES</span></div>
    <p class="plug-note">Anything else Ask AI should be allowed to read. Pick the service and paste a read-only key - that is all that is needed. The project or account name is optional; fill it only if the service needs one. Google, Gmail and Outlook connect by signing in rather than with a key - that comes next.</p>
    <label class="plug-field"><span>Service</span>
      <span class="plug-search"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input type="search" data-plug-search placeholder="Search ${PLUG_LIST.length} services - try Stripe, Gmail, Vercel" value="${esc(S.plugQuery || '')}" autocomplete="off" ${canEdit ? '' : 'disabled'} /></span>
    </label>
    <div class="plug-list" role="listbox" aria-label="Services">${rows}</div>
    <p class="plug-picked-line">${picked ? `&#10003; <strong>${esc(picked.label)}</strong> picked - now paste its read-only key below.` : '&#10003; Nothing picked yet - search above and tap a service.'}</p>
    <label class="plug-field"><span>Project, team or account (optional)</span>
      <input type="text" data-plug-add-label placeholder="Optional - e.g. owner/repo, ENG, or an account ID" ${canEdit ? '' : 'disabled'} /></label>
    <label class="plug-field"><span>Read-only key</span>
      <span class="conn-pass"><input type="password" data-plug-add-key placeholder="Paste the key" autocomplete="off" ${canEdit ? '' : 'disabled'} /><button type="button" class="conn-eye" data-act="conn-eye" aria-label="Show key">${icon('eye')}</button></span>
    </label>
    <p class="plug-help">Only the key is needed. Use a read-only key so Ask AI can read this service but never change anything there.${picked && isOn(picked.slug) ? ' This one is connected already - saving a new key replaces it.' : ''}</p>
    <button type="button" class="plug-connect" data-act="plug-connect" ${canEdit && picked ? '' : 'disabled'}>+ Connect</button>
  </div>`;
}

function pluginsSection(canEdit) {
  const P = S.plugins;
  const avail = PLUG_FEATURED.length + PLUG_LIST.length;
  let body;
  if (!P) body = `<div class="plug-card"><p class="plug-note">Reading the saved connections...</p></div>`;
  else if (P.error) body = `<div class="plug-card"><p class="plug-note">Saved connections could not be read. ${esc(P.error)}</p></div>`;
  else body = `<div class="plug-grid">${PLUG_FEATURED.map((p) => plugCard(p, canEdit)).join('')}</div>` + plugAddCard(canEdit);
  return `<section class="plug-zone" aria-label="Plugins">
    <div class="plug-head"><div><h2>Plugins</h2><p>Connect your developer tools and workspaces for daily operational briefings.</p></div>
    <span class="plug-avail"><i aria-hidden="true"></i>${avail} available</span></div>
    ${body}
  </section>`;
}

/* The service search filters the list in place: a re-render on every
   keystroke would drop the caret, and the list is all that moves. */
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (!el || !el.dataset || el.dataset.plugSearch === undefined) return;
  const q = String(el.value || '').toLowerCase();
  S.plugQuery = el.value;
  document.querySelectorAll('.plug-row').forEach((r) => {
    r.style.display = !q || String(r.dataset.label || '').includes(q) ? '' : 'none';
  });
});

function connectionsPane() {
  const C = S.conn || {};
  // The people a feed can be handed to. A machine that delivers every day must
  // deliver to somebody: an ownerless lead appears on every desk and is rung by
  // none. The list is the shop's own people, not only Sales - an office manager
  // may well be the one who rings the IndiaMART queue.
  const OWNERS = (C.owners || []).length
    ? C.owners
    : (S.d.users || []).filter((u) => u.active).map((u) => ({ sub: u.sub, name: u.name, email: u.email, dept: u.dept }));
  const canEdit = C.canEdit !== false && cap('conn');
  if (C.error) {
    return `<div class="card conn-card"><div class="conn-empty">
      <p>The connections could not be read.</p>
      <p class="muted">${esc(C.error)}</p>
      <button class="sc-btn" data-act="conn-reload">Try again</button>
    </div></div>`;
  }
  if (!C.channels) {
    return `<div class="card conn-card"><div class="conn-empty"><p>Reading the connections...</p></div></div>`;
  }
  const live = C.channels.filter((ch) => ch.enabled).length;
  const recent = C.recent || [];
  const when = (iso) => {
    if (!iso) return 'never';
    const days = Math.round((Date.now() - new Date(iso).getTime()) / 86400000);
    if (days <= 0) return 'today';
    if (days === 1) return 'yesterday';
    if (days < 30) return `${days} days ago`;
    return fmt(String(iso).slice(0, 10));
  };
  const CONN_ICONS = { indiamart: 'building', website: 'monitor', email: 'mail', whatsapp: 'whatsapp', phone: 'phone', instagram: 'instagram' };
  const card = (ch) => {
    const level = !ch.enabled ? 'off' : (ch.needsSecret && !ch.hasSecret ? 'warn' : 'on');
    const word = level === 'on' ? 'Connected' : (level === 'warn' ? 'Needs a key' : 'Not connected');
    return `<div class="conn-service${ch.enabled ? ' is-on' : ''}" data-conn="${esc(ch.key)}">
      <div class="conn-top">
        <span class="conn-ico" aria-hidden="true">${icon(CONN_ICONS[ch.key] || 'grid')}</span>
        <h3>${esc(ch.label)}</h3>
        <span class="conn-state ${level}"><span class="conn-dot" aria-hidden="true"></span>${word}</span>
      </div>
      <p class="conn-note">${esc(ch.note)}</p>

      ${ch.fields && ch.fields.length ? `<div class="conn-fields">
        ${ch.fields.map((f) => `<label class="conn-field">
          <span>${esc(f.label)}${f.secret && f.set ? ' · set' : ''}</span>
          <span class="conn-pass"><input type="${f.secret ? 'password' : 'text'}" data-conn-field="${esc(f.key)}"
            data-channel="${esc(ch.key)}" placeholder="${esc(f.hint || '')}"
            value="${f.secret ? '' : esc(f.value || '')}" autocomplete="off" ${canEdit ? '' : 'disabled'} />${f.secret ? `<button type="button" class="conn-eye" data-act="conn-eye" aria-label="Show key">${icon('eye')}</button>` : ''}</span>
        </label>`).join('')}
      </div>` : ''}

      ${ch.needsSecret ? `<label class="conn-field conn-key">
        <span>Key${ch.hasSecret ? ' · one is set' : ''}</span>
        <span class="conn-pass"><input type="password" data-conn-key="${esc(ch.key)}" autocomplete="off"
          placeholder="${ch.hasSecret ? 'Leave blank to keep the one you have' : 'Generate or paste the sender\'s key'}"
          ${canEdit ? '' : 'disabled'} /><button type="button" class="conn-eye" data-act="conn-eye" aria-label="Show key">${icon('eye')}</button></span>
      </label><p class="conn-help-line">${ch.hasSecret ? 'One key is set. Leave it blank to keep it.' : 'Paste the key from the channel dashboard, or switch on and one is generated for you.'} <button type="button" class="conn-text-link" data-act="conn-help" data-key="${esc(ch.key)}">How it works</button></p>` : ''}

      <label class="conn-url">
        <span>Posts to</span>
        <input type="text" readonly value="${esc(ch.url)}" data-conn-url="${esc(ch.key)}" />
        <button type="button" class="sc-btn ghost" data-act="conn-copy" data-key="${esc(ch.key)}">Copy</button>
      </label>

      <label class="conn-owner">
        <span>Own what arrives</span>
        <select data-conn-owner="${esc(ch.key)}" ${canEdit ? '' : 'disabled'}>
          <option value="">Nobody: everybody sees it, nobody owns it</option>
          ${OWNERS.map((p) => `<option value="${esc(p.sub)}"${ch.ownerSub === p.sub ? ' selected' : ''}>${esc(p.name || p.email)}${p.dept ? ' \u00b7 ' + esc(p.dept) : ''}</option>`).join('')}
        </select>
        <small>${ch.ownerSub ? 'Every enquiry from this feed lands on them.' : 'An enquiry with no owner is the one nobody rings.'}</small>
      </label>

      <p class="conn-last${ch.lastOk === false ? ' bad' : ''}">
        Last enquiry: ${esc(when(ch.lastAt))}${ch.lastNote ? ` · ${esc(ch.lastNote)}` : ''}
      </p>
      <div class="conn-actions">
        <button class="sc-btn conn-save" data-act="conn-toggle"
          data-key="${esc(ch.key)}" data-on="1" ${canEdit ? '' : 'disabled'}>
          &#10003; Save connection
        </button>
        ${ch.enabled ? `<button class="sc-btn ghost conn-off" data-act="conn-toggle" data-key="${esc(ch.key)}" data-on="0" ${canEdit ? '' : 'disabled'}>Switch off</button>` : ''}
        ${ch.needsSecret ? '' : `<button class="sc-btn ghost" data-act="conn-help" data-key="${esc(ch.key)}">How it works</button>`}
      </div>
      ${S.connHelp === ch.key ? `<p class="conn-setup">${esc(ch.setup)}</p>` : ''}
      ${S.conn && S.conn.secretOnce && S.conn.secretOnce.key === ch.key ? `<div class="conn-once">
        <p>Paste this into ${esc(ch.label)} now - it is shown once and cannot be read back.</p>
        <code>${esc(S.conn.secretOnce.value)}</code>
      </div>` : ''}
    </div>`;
  };

  const panchangOn = !!(S.panchangConn && S.panchangConn.connected);
  const panchangCard = `<div class="conn-service${panchangOn ? ' is-on' : ''}" data-conn="panchang">
      <div class="conn-top">
        <span class="conn-ico" aria-hidden="true">${icon('calendar')}</span>
        <h3>Panchang calendar</h3>
        <span class="conn-state ${S.panchangConn ? (panchangOn ? 'on' : 'warn') : 'off'}"><span class="conn-dot" aria-hidden="true"></span>${S.panchangConn ? (panchangOn ? 'Connected' : 'Needs a key') : 'Checking'}</span>
      </div>
      <p class="conn-note">Tithi, nakshatra and Rahu Kaal under the calendar in Planning. The key lives in the server secret (SHUBH_API_KEY), never in the browser.</p>
      <p class="conn-setup">${panchangOn
        ? 'Connected. Pick any date in the Planning calendar and its panchang appears under the grid.'
        : 'Not connected yet. Add the free Shubh key as the server secret SHUBH_API_KEY (Cloudflare worker settings), then press Refresh. <a href="https://shubh.live/developers" target="_blank" rel="noopener">Get a free key</a>'}</p>
    </div>`;

  return `<div class="conn-page">
    <div class="conn-head">
      <div>
        <h2>Connections</h2>
        <p>${live ? `${live} of ${C.channels.length} switched on.` : 'Nothing is switched on yet.'} Leads from these land in Enquiries, with the phone number as the key so the same person does not arrive twice.</p>
      </div>
      <span class="conn-head-side">
        <span class="conn-count-pill"><i aria-hidden="true"></i>${C.channels.length} available</span>
        <button class="sc-btn ghost" data-act="conn-reload">Refresh</button>
      </span>
    </div>

    <div class="conn-grid">${C.channels.map(card).join('')}${panchangCard}</div>

    ${pluginsSection(canEdit)}
    <div class="card conn-log">
      <div class="sc-card-head"><div><h2>What arrived</h2><p>The last ${recent.length} messages from every channel.</p></div></div>
      ${recent.length ? `<table class="sc-table">
        <thead><tr><th>When</th><th>Channel</th><th>What happened</th><th>Enquiry</th></tr></thead>
        <tbody>${recent.map((r) => `<tr>
          <td>${esc(fmt(String(r.at || '').slice(0, 10)))}</td>
          <td>${esc((CHANNEL_LABELS[r.channel] || r.channel))}</td>
          <td>${esc(r.note || r.outcome)}</td>
          <td>${r.lead_id ? `<button class="sc-link" data-act="dash-lead" data-id="${esc(r.lead_id)}">Open</button>` : '<span class="muted">-</span>'}</td>
        </tr>`).join('')}</tbody>
      </table>` : `<p class="sc-empty">Nothing yet. The first message a channel delivers appears here, including the ones it could not read.</p>`}
    </div>
  </div>`;
}

const CHANNEL_LABELS = {
  indiamart: 'IndiaMART', website: 'Website form', email: 'Email',
  whatsapp: 'WhatsApp', phone: 'Phone', instagram: 'Instagram',
};

function viewSettings() {
  loadTwoStep();
  loadConnections();
  const me = S.d.me || {};
  const s = S.d.settings || {};
  const users = S.d.users || [];
  // Two different keys, because they answer two different questions. `settings`
  // is "may this account move the plan and the mail"; access control is the
  // matrix itself, and it belongs to the login an admin ticked for it.
  const canEdit = cap('settings');
  const canAccess = canEditAccess(S.d && S.d.me);
  const canPower = cap('users');
  const hasAdmin = users.some((x) => x.active && String(x.role || '') === 'admin');
  // A workspace with no Admin yet has nobody else to finish the setup, so the
  // owner keeps the letterhead until one exists. A viewer does not: the tab is
  // a form they cannot move, and a form that is all locks is not a tab.
  const backOffice = canAccess || (!hasAdmin && FULL_ROLES.includes(me.role));
  // The mail server, the senders and the escalation day are plumbing: the
  // Worker refuses them from anybody else, so the page does not offer them.
  const canPlumb = canEdit && (canAccess || !hasAdmin);
  const nfy = s.notify || { email: false, whatsapp: false, webhook: '', escalate: 2 };
  const tzList = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Europe/London', 'America/New_York', 'UTC'];
  const tzNow = tzList.includes(nfy.tz) ? nfy.tz : 'Asia/Kolkata';
  const channels = (S.d.meta && S.d.meta.channels) || {};
  const outbox = S.d.notifications || [];

  // Planning, Mail and Team are the `settings` tick. Connections is `conn`, and
  // it is the last tab. The two are separate so an admin can hand out the
  // channels without handing out the shop's planning numbers.
  // Planning, Mail and Team are the `settings` tick; Connections is `conn`, and it
  // is the last tab. The two are separate so an admin can hand out the channels
  // without handing out the shop's own planning numbers.
  //
  // Both sets are always drawn, and closed rather than hidden: the fields show
  // greyed with a lock, which is the difference between "you cannot change this"
  // and "this does not exist". Only Connections - which is nothing but a form of
  // keys - is absent entirely for somebody who was never given it.
  const TABS = [
    { id: 'planning', label: 'Planning', icon: 'chart' },
    { id: 'mail', label: 'Mail', icon: 'send' },
    { id: 'team', label: 'Team', icon: 'users' },
    { id: 'activity', label: 'Activity', icon: 'clock' },
  ];
  if (canAccess) TABS.push({ id: 'access', label: 'Access', icon: 'lock' });
  if (backOffice) TABS.push({ id: 'documents', label: 'Documents', icon: 'file' });
  if (canAccess) TABS.push({ id: 'data', label: 'Data', icon: 'gear' });
  // Last, and only for the people ticked for it. Connections is its own point in
  // Access control: it hands out webhook keys, which is a different thing to
  // trust somebody with than the planning numbers.
  if (cap('conn')) TABS.push({ id: 'connections', label: 'Connections', icon: 'link' });

  // Opens on the first tab this account actually has: somebody ticked only for
  // Connections would otherwise land on an empty Planning panel.
  // Opens where the work is, not where the tab bar starts. Activity is a log, so
  // an account holding only `conn` would otherwise land there; the first tab the
  // person can actually change is the one they came for.
  const firstEdit = ['planning', 'connections'].find((id) => TABS.some((t) => t.id === id));
  const tab = TABS.some((t) => t.id === S.settingsTab) ? S.settingsTab : (firstEdit || TABS[0].id);
  const panel = (id, html) => `<div class="set-panel" data-set-panel="${id}"${tab === id ? '' : ' hidden'}>${html}</div>`;

  return `
  ${settingsProfileCard()}
  ${twoStepOpen() ? twoStepCard() : ''}

  <div class="set-tabs" role="tablist" aria-label="Settings">
    ${TABS.map((t) => `<button type="button" role="tab" aria-selected="${tab === t.id}"
      class="set-tab${tab === t.id ? ' on' : ''}" data-act="set-tab" data-tab="${t.id}">
      ${icon(t.icon)}<span>${esc(t.label)}</span></button>`).join('')}
  </div>

  ${cap('conn') ? panel('connections', connectionsPane()) : ''}
  ${panel('planning', planningPane(s, canEdit, canPlumb))}
  ${panel('mail', `${myMailPane()}${mailAdminPane(s, nfy, canEdit, canPlumb, tzNow, channels, outbox)}`)}
  ${panel('team', `${teamPane(canEdit)}${canEdit || canAccess ? assignPane(s, canEdit) : ''}`)}
  ${panel('activity', activityPane())}
  ${canAccess ? panel('access', `<div class="card flush access-card" data-access-card>${accessCardHtml(canAccess, canPower)}</div>`) : ''}
  ${backOffice ? panel('documents', documentsPanel(canEdit)) : ''}
  ${canAccess ? panel('data', dataPane()) : ''}`;
}

/* A number and its unit in one box: the unit is part of the question ("days",
 * "MT / day"), and reading it inside the field is faster than a column header. */
function unitField(label, name, value, unit, enabled, step, highlight) {
  return `<label class="set-field${highlight ? ' focus' : ''}">
    <span>${label}</span>
    <span class="set-unitbox">
      <input type="number" step="${step || 1}" min="0" data-set="${name}" value="${esc(value)}" ${enabled ? '' : 'disabled'} />
      <i>${esc(unit)}</i>
    </span>
  </label>`;
}

function numField(label, name, value, enabled, step) {
  return `<label class="field"><span>${esc(label)}</span>
    <input type="number" step="${step || 1}" min="0" data-set="${name}" value="${esc(value)}" ${enabled ? '' : 'disabled'} /></label>`;
}

/* ── activity ──────────────────────────────────────────────── */
async function loadActivity(append = false) {
  const A = S.activity;
  if (!canSeeActivity()) { A.rows = []; return; }
  if (A.loading) return;
  A.loading = true;
  try {
    const before = append && A.rows && A.rows.length ? A.rows[A.rows.length - 1].id : '';
    const qs = new URLSearchParams({ limit: '150', entity: A.entity === 'all' ? '' : A.entity, q: A.q });
    if (A.actor) qs.set('actor', A.actor);
    if (A.from) qs.set('from', A.from);
    if (A.to) qs.set('to', A.to);
    if (before) qs.set('before', String(before));
    const res = await api('/api/activity?' + qs.toString());
    A.rows = append ? [...(A.rows || []), ...(res.activity || [])] : res.activity || [];
    A.entities = res.entities || A.entities;
    A.actors = res.actors || A.actors;
    A.at = Date.now();
    A.dirty = false;
  } catch (e) {
    toast(e.message || 'Could not load activity', 'err');
    if (!append) A.rows = [];
  } finally {
    A.loading = false;
  }
  if (S.view === 'activity') render();
}

const ENTITY_LABEL = {
  order: 'Orders', dispatch: 'Dispatches', user: 'Users', settings: 'Settings',
  session: 'Sessions', stakeholder: 'Teams', person: 'People', access: 'Access requests',
  notify: 'Alerts', import: 'Imports', replan: 'Planning', workspace: 'Workspace', dept: 'Departments',
};

/**
 * The action in words, for the rows whose detail the server did not write.
 *
 * A log is read by a person, and `stage_done` is not a sentence. Most events
 * already carry their own line; this is the floor, so no row can ever read as a
 * code somebody has to decode.
 */
const ACTION_WORD = {
  create: 'created it',
  update: 'changed it',
  delete: 'deleted it',
  stage_done: 'ticked a stage',
  stage_reopen: 'reopened a stage',
  assign: 'changed who holds a stage',
  approved: 'gave final approval',
  approval_reset: 'reopened the approval',
  note: 'added a note',
  note_delete: 'deleted a note',
  tags: 'changed the tags',
  person_add: 'added a department contact',
  person_remove: 'removed a department contact',
  import: 'imported rows',
  import_check: 'checked an import',
  backup: 'downloaded a backup',
  broadcast: 'sent a message to the team',
  sweep: 'ran the alert sweep',
  event_sweep: 'ran the event-mail sweep',
  digest: 'sent the briefing',
  retry: 're-sent messages that had failed',
  escalation: 'ran the escalation sweep',
  request: 'asked for access',
  signin: 'signed in',
  signin_fail: 'failed a sign-in',
  signout: 'signed out',
  password: 'changed a password',
  role: 'changed a role',
  profile: 'changed a profile',
  photo: 'changed a profile photo',
  'access-changed': 'changed the permission matrix',
  settings: 'changed the settings',
};

function eventText(e, fallback) {
  if (e.detail) return e.detail;
  const verb = ACTION_WORD[e.action];
  if (!verb) return String(e.action || '').replace(/_/g, ' ') || fallback || 'changed something';
  const what = ENTITY_LABEL[e.entity] ? ` - ${ENTITY_LABEL[e.entity].toLowerCase()}` : '';
  return `${verb}${what}`;
}

function viewActivity() {
  const A = S.activity;
  // Opened, or something moved while it was open: read it again. The list is
  // kept on screen while that happens, so the page never blanks between reads.
  if ((A.dirty || A.rows === null) && !A.loading) {
    A.dirty = false;
    loadActivity();
    if (A.rows === null) return `<div class="empty">Loading activity…</div>`;
  }
  const rows = A.rows || [];
  const today = todayLocal();
  return `<div class="card flush">
    <div class="card-head">
      <div class="lead">
        <span class="head-ico grey">${icon('clock')}</span>
        <div>
          <p class="h-eyebrow">Audit trail</p><h3>Who changed what</h3>
          <p class="sub-line" style="margin:2px 0 0">${
  A.at ? `Read again ${relTime(new Date(A.at).toISOString())} - it re-reads itself whenever anything changes` : 'Reading…'}</p>
        </div>
      </div>
      <div class="inline">
        <button type="button" class="btn ghost small" data-act="audit-refresh"
          title="Read the trail again">${icon('clock')}<span>Read again</span></button>
        <label class="search-wrap">
          ${icon('search')}
          <input class="search" id="auditQ" placeholder="Search activity…" value="${esc(A.q)}" />
        </label>
        <select id="auditEntity">
          <option value="all">Everything</option>
          ${A.entities.map((e) => `<option value="${esc(e)}" ${A.entity === e ? 'selected' : ''}>${esc(ENTITY_LABEL[e] || e)}</option>`).join('')}
        </select>
      </div>
    </div>
    <div class="audit-filters">
      <label class="field compact"><span>Whose change</span>
        <select id="auditActor">
          <option value="">Anyone</option>
          ${(A.actors || []).map((a) => `<option value="${esc(a.sub)}" ${A.actor === a.sub ? 'selected' : ''}>${esc(a.name || a.sub)}</option>`).join('')}
        </select>
      </label>
      <label class="field compact"><span>From</span>
        <input type="date" id="auditFrom" value="${esc(A.from)}" max="${esc(today)}" />
      </label>
      <label class="field compact"><span>To</span>
        <input type="date" id="auditTo" value="${esc(A.to)}" max="${esc(today)}" />
      </label>
      ${A.actor || A.from || A.to || A.q || A.entity !== 'all'
        ? '<button class="btn ghost small" data-act="audit-clear">Clear filters</button>'
        : ''}
    </div>
    <div style="padding:6px 18px 16px">
    ${rows.length ? `<div class="timeline">${rows.map((e) => `
      <div class="tl-row">
        <div class="tl-time" title="${esc(stampLong(e.at))}">
          <span data-rel="${esc(e.at)}">${esc(relTime(e.at))}</span>
          <b class="tl-clock">${esc(clockOf(e.at))}</b>
        </div>
        <div class="tl-body">
          <span class="tl-badge">${esc(ENTITY_LABEL[e.entity] || e.entity)}</span>
          <strong>${esc(e.actor_name || 'System')}</strong> ${esc(eventText(e, 'changed something'))}
          ${e.entity_id ? `<span class="mono" style="color:var(--text-3)"> · ${esc(e.entity_id)}</span>` : ''}
        </div>
      </div>`).join('')}</div>
      <div class="inline" style="justify-content:center;margin-top:16px">
        <button class="btn ghost small" data-act="audit-more">Load older</button>
      </div>`
      : `<div class="empty">${A.q || A.entity !== 'all' || A.actor || A.from || A.to ? 'Nothing matches that filter.' : 'No activity yet.'}</div>`}
    </div>
  </div>`;
}

/* ══════════════════════════════════════════════════════════════
   modals
   ══════════════════════════════════════════════════════════════ */
/**
 * Remember a drawer's open state as it is used.
 *
 * `toggle` does not bubble, so it is caught on the way down. Nothing is saved to
 * the server: this is the shape of the page, not a setting - the next person who
 * signs in on this browser starts with the drawers as the page defines them.
 */
/** A "typing" hint goes out at most once every two seconds, and never waits. */
const TYPING = { at: 0, doc: '' };
function sayTyping() {
  const doc = S.docEdit;
  if (!doc || !doc.kind || !doc.id) return;
  const key = `${doc.kind}:${doc.id}`;
  const now = Date.now();
  if (TYPING.doc === key && now - TYPING.at < 2000) return;
  if (!LIVE.ws || LIVE.ws.readyState !== 1) return;
  TYPING.doc = key;
  TYPING.at = now;
  try { LIVE.ws.send(JSON.stringify({ t: 'typing', doc: key })); } catch { /* socket closing */ }
}

document.addEventListener('input', (ev) => {
  // Writing on a sheet somebody else may also have open: the hint is a courtesy,
  // the 409 on save is the guard.
  if (S.docEdit && ev.target && ev.target.closest && ev.target.closest('#view [contenteditable]')) sayTyping();
  const box = ev.target && ev.target.closest ? ev.target.closest('[data-notice-new]') : null;
  if (box) S.noticeDraft = String(box.value || '');
  // The project list filters under the cursor: only the list is rewritten, so
  // the box keeps focus and the page does not move while somebody types.
  // The sales desk's search filters as it is typed, without a round trip: the
  // whole board is already in the browser.
  const salesQ = ev.target && ev.target.closest ? ev.target.closest('#salesQ') : null;
  if (salesQ) {
    S.sales = { ...S.sales, q: String(salesQ.value || ''), limit: 0 };
    const host = $('#view');
    if (host) {
      const live = $('#salesQ');
      const keep = live ? live.value : '';
      const pos = live && live.selectionStart !== undefined ? live.selectionStart : null;
      render();
      const again = $('#salesQ');
      if (again) { again.value = keep; if (pos !== null) { try { again.setSelectionRange(pos, pos); } catch (_) { /* not a text input */ } } }
    }
    return;
  }
  const search = ev.target && ev.target.closest ? ev.target.closest('[data-rep-search]') : null;
  if (search) {
    S.repPick = String(search.value || '');
    const host = $('#repPickList');
    if (host) host.innerHTML = repPickRows();
  }
  // A quotation totals as it is typed. Only the amount column and the figures
  // under it are rewritten, so the cursor stays in the box being typed in.
  if (ev.target && ev.target.closest && ev.target.closest('.q-editor')) repaintQuoteTotals();
});

document.addEventListener('change', (ev) => {
  const owner = ev.target && ev.target.closest ? ev.target.closest('[data-act="sales-owner"]') : null;
  if (owner) {
    S.sales = { ...S.sales, owner: owner.value || '', limit: 0 };
    render();
    return;
  }
  // A feed's owner is a <select>, and a select fires change, not click. Doing it
  // in the click delegate is the shape of bug that leaves a dropdown looking
  // saved and saving nothing.
  const feedOwner = ev.target && ev.target.closest ? ev.target.closest('[data-conn-owner]') : null;
  if (feedOwner) { ACTIONS['conn-owner'](feedOwner); return; }
  const status = ev.target && ev.target.closest ? ev.target.closest('[data-rep-status]') : null;
  if (status) {
    S.repStatus = status.value || '';
    render();
    return;
  }
  const pick = ev.target && ev.target.closest ? ev.target.closest('[data-report-order]') : null;
  if (!pick) return;
  location.hash = '#/report/order/' + encodeURIComponent(pick.value) + '/sheet';
});

document.addEventListener('change', (ev) => {
  const pick = ev.target && ev.target.closest ? ev.target.closest('[data-statement-customer]') : null;
  if (!pick) return;
  location.hash = '#/statement/' + encodeURIComponent(pick.value);
});

document.addEventListener('toggle', (ev) => {
  const el = ev.target;
  if (!el || el.tagName !== 'DETAILS' || !el.dataset || !el.dataset.drawer) return;
  S.doors[el.dataset.drawer] = !!el.open;
}, true);

function closeModal() {
  // The viewer forgets its order with the panel: a stale id would let an arrow
  // key step through files on a screen that is no longer there.
  if (S.look) S.look.orderId = null;
  const host = $('#modal');
  if (pendingPasswordResolve) { const r = pendingPasswordResolve; pendingPasswordResolve = null; r(null); }
  host.classList.remove('open');
  host.innerHTML = '';
}


/* ── command palette (Ctrl/⌘ K) ────────────────────────────────
   The fastest way through the app: jump to a screen, find an order or a
   customer, or run an action you already know you want. Same idea as Linear,
   Notion and GitHub. */
const PALETTE = { open: false, q: '', index: 0, items: [] };

function paletteItems(query) {
  const q = String(query || '').trim().toLowerCase();
  const out = [];
  const screens = Object.entries(VIEWS).filter(([id]) => {
    if (id === 'users' || id === 'settings') return !!(cap('users') || cap('settings'));
    return true;
  });
  for (const [id, v] of screens) {
    out.push({ kind: 'Go to', label: v.title, hint: v.sub, run: () => { location.hash = '#/' + id; } });
  }
  if (cap('order')) out.push({ kind: 'Action', label: 'New order', hint: 'Create an order from a customer PO', run: () => orderModal(null) });
  if (cap('order')) out.push({ kind: 'Action', label: 'New customer', hint: 'Add to the customer master', run: () => customerModal(null) });
  if (cap('disp')) out.push({ kind: 'Action', label: 'Dispatch entry', hint: 'Record a batch, vehicle and invoice', run: () => dispatchModal(null) });
  out.push({ kind: 'Action', label: 'Export orders', hint: 'Download the order book as CSV', run: () => exportOrders() });
  // The order book's toolbar is two buttons now, so the third tool it used to
  // carry - save the current filters under a name - lives here instead.
  out.push({ kind: 'Action', label: 'Save this view', hint: 'Keep the order book filters as a named view', run: () => saveViewModal() });
  // The paper is a command too: Cmd-K then "report" is how the office will use it.
  out.push({ kind: 'Action', label: 'The Whole Book', hint: 'Every register on A4, ready to print or save as PDF', run: () => { location.hash = '#/report/full'; } });
  out.push({ kind: 'Action', label: 'Order register', hint: 'A4 register of the order book', run: () => { location.hash = '#/report/orders'; } });
  out.push({ kind: 'Action', label: 'Dispatch register', hint: 'A4 register of every lorry load', run: () => { location.hash = '#/report/dispatch'; } });
  out.push({ kind: 'Action', label: 'Toggle theme', hint: 'Light / dark', run: () => toggleTheme() });

  const orders = (S.d && S.d.orders) || [];
  const customers = S.customers.rows || [];
  const orderItem = (o) => ({
    kind: 'Order',
    label: `${o.id} · ${o.customer || 'No customer'}`,
    hint: `${o.live.stage} · ${orderMt(o.mt)} MT · ${o.live.rag}`,
    run: () => { location.hash = '#/orders'; openDrawer(o.id); },
  });
  const custItem = (c) => ({
    kind: 'Customer',
    label: c.name,
    hint: [c.city, c.contact, c.orders ? `${c.orders} orders` : ''].filter(Boolean).join(' · '),
    run: () => { S.customers.q = c.name; location.hash = '#/customers'; },
  });

  // People are searchable from here too. "rushikesh" used to find nothing in the
  // one search box the app calls "search everything", which is the whole reason
  // it felt broken.
  const people = (S.d.users || []).filter((u) => u.active !== 0);
  const personItem = (u) => ({
    kind: 'Person',
    label: `${u.name || u.email || 'Unnamed'}${u.dept ? ' · ' + u.dept : ''}`,
    hint: `${roleLabel(u.role)}${u.email ? ' · ' + u.email : ''}`,
    run: () => { location.hash = '#/users'; setTimeout(() => personCardModal(u), 160); },
  });

  if (!q) return out.slice(0, 9).concat(orders.slice(0, 3).map(orderItem));
  // Closest match first, so the first letter already lifts the right row.
  const rank = (items, textOf) => items
    .map((it) => ({ it, s: Math.max(0, ...textOf(it).map((t) => matchScore(t, q))) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.it);
  return [
    ...rank(out, (i) => [i.label, i.hint]),
    ...rank(orders, (o) => [o.id, o.customer, o.project, o.ref]).slice(0, 6).map(orderItem),
    ...rank(customers, (c) => [c.name, c.city, c.contact, c.email, c.gstin]).slice(0, 4).map(custItem),
    ...rank(people, (u) => [u.name, u.email, u.dept, roleLabel(u.role)]).slice(0, 5).map(personItem),
  ].slice(0, 24);
}

function paletteRender() {
  const host = $('#palette');
  if (!host) return;
  const items = PALETTE.items;
  if (PALETTE.index >= items.length) PALETTE.index = Math.max(0, items.length - 1);
  host.innerHTML = `
    <div class="palette-backdrop" data-act="palette-close"></div>
    <div class="palette" role="dialog" aria-label="Command palette">
      <div class="palette-input">
        ${icon('search')}
        <input id="paletteQ" value="${esc(PALETTE.q)}" placeholder="Search orders, customers, screens, actions…" autocomplete="off" spellcheck="false" />
        <kbd class="palette-esc">esc</kbd>
        <!-- A pointer user had no way out of this dialog. Esc, the backdrop and
             ⌘K were all available and all invisible, so the only exit anyone
             found was pressing Esc on a keyboard they were not using. -->
        <button class="palette-x" type="button" data-act="palette-close"
                aria-label="Close search" title="Close - Esc">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 6l12 12M18 6L6 18"/>
          </svg>
        </button>
      </div>
      <div class="palette-list">
        ${items.length ? items.map((it, i) => `
          <button class="palette-item ${i === PALETTE.index ? 'sel' : ''}" data-palette-i="${i}">
            <span class="pi-kind">${esc(it.kind)}</span>
            <span class="pi-main"><b>${esc(it.label)}</b>${it.hint ? `<small>${esc(it.hint)}</small>` : ''}</span>
            ${i === PALETTE.index ? '<span class="pi-enter">↵</span>' : ''}
          </button>`).join('') : '<div class="empty" style="padding:22px">Nothing matches that.</div>'}
      </div>
      <div class="palette-foot">
        <span><kbd>↑</kbd><kbd>↓</kbd> move</span><span><kbd>↵</kbd> open</span><span><kbd>esc</kbd> close</span>
      </div>
    </div>`;
  host.hidden = false;
  const input = $('#paletteQ');
  if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
}

function paletteOpen() {
  if (!S.d) return;
  PALETTE.open = true;
  PALETTE.q = '';
  PALETTE.index = 0;
  PALETTE.items = paletteItems('');
  paletteRender();
  if (!S.customers.rows) api('/api/customers').then((r) => { S.customers.rows = r.customers || []; }).catch(() => {});
}

function paletteClose() {
  PALETTE.open = false;
  const host = $('#palette');
  if (host) { host.hidden = true; host.innerHTML = ''; }
}

function paletteMove(delta) {
  if (!PALETTE.items.length) return;
  PALETTE.index = (PALETTE.index + delta + PALETTE.items.length) % PALETTE.items.length;
  paletteRender();
}

function paletteRun(i) {
  const item = PALETTE.items[i];
  if (!item) return;
  paletteClose();
  try { item.run(); } catch (e) { toast(e.message || 'Could not run that', 'err'); }
}

let pendingPasswordResolve = null;

/**
 * The password that is checked before a key changes hands.
 *
 * Granting Owner or Admin asks the person doing it for **their own** password. It is sent as `confirm` and
 * verified on the server (see `confirmPromotion` in the Worker) - the check
 * cannot live in this file, because this file is served to every browser. The
 * old gate was exactly that: a constant inside the app, compared in the page,
 * with its default password written in the source.
 *
 * Cancel resolves to null, so the caller can put the control back where it was.
 */
async function askPromotionPassword(what) {
  const pw = await askPassword(
    'Confirm with password',
    `Making somebody ${what} needs your own password. It is checked on the server, not in this page.`,
  );
  if (pw === null || pw === '') return { cancelled: true };
  return { confirm: pw };
}
function askPassword(title, sub) {
  return new Promise((resolve) => {
    pendingPasswordResolve = resolve;
    modal({ title, sub, body: field('Your password', 'pw', '', 'password', 'required autofocus'), submit: 'Confirm',
      async onSubmit(data) { pendingPasswordResolve = null; resolve(String(data.pw || '')); closeModal(); }
    });
  });
}
function modal(opts) {
  const host = $('#modal');
  host.classList.add('open');
  // data-modal-close on the backdrop: clicking outside a dialog is the first
  // thing a pointer user tries, and it did nothing here - leaving Cancel as the
  // only exit on a form that may be several fields long.
  host.innerHTML = `<div class="modal-backdrop" ${opts.backdropClose === false ? '' : 'data-modal-close'}>
    <form class="${['modal', opts.wide ? 'wide' : '', opts.centerTitle ? 'center-title' : '', opts.profile ? 'profile' : '', opts.className || ''].filter(Boolean).join(' ')}" id="modalForm" autocomplete="off">
      ${opts.closeX ? '<button type="button" class="modal-x" data-modal-close aria-label="Close">✕</button>' : ''}
      ${opts.headHtml || `<h3>${esc(opts.title)}</h3>
      ${opts.sub ? `<p class="modal-sub">${esc(opts.sub)}</p>` : ''}`}
      ${opts.body}
      ${opts.plain ? '' : `<div class="form-actions">
        ${opts.footNote ? `<p class="form-foot-note">${opts.footNote}</p>` : ''}
        <button type="button" class="btn ghost" data-modal-close>${opts.cancelHtml || 'Cancel'}</button>
        <button type="submit" class="btn ${opts.submitClass || 'primary'}">${opts.submitHtml || esc(opts.submit || 'Save')}</button>
      </div>`}
    </form>
  </div>`;
  const form = $('#modalForm');
  wirePwMeters(host);
  wireDeptPickers(host);
  syncDesignersField(form);
  // The Add-user card carries the password it will set, in a field, following the
  // name as it is typed. The field is there to be read and copied before the mail
  // goes - and to be typed over, which is what "password dalne ka option hi nahi
  // hai" was asking for. Once somebody touches it, it stops following: a typed
  // password is theirs, not the office rule's.
  const autoPwField = form.querySelector('[data-auto-pw-input]');
  if (autoPwField) {
    const nameField = form.querySelector('[name="name"]');
    const emailField = form.querySelector('[name="email"]');
    const follow = () => {
      if (autoPwField.dataset.touched === '1') return;
      autoPwField.value = standardPassword(
        nameField ? nameField.value : '',
        emailField ? emailField.value : '',
      );
    };
    autoPwField.addEventListener('input', () => { autoPwField.dataset.touched = '1'; });
    if (nameField) nameField.addEventListener('input', follow);
    if (emailField) emailField.addEventListener('input', follow);
    follow();
  }
  // Only a click on the backdrop itself closes. `$$('[data-modal-close]')` would
  // also bind the form's children, because a click inside the form bubbles to
  // the backdrop - so Save, Cancel and every input would dismiss the dialog.
  $$('[data-modal-close]', host).forEach((b) => {
    b.addEventListener('click', (ev) => {
      if (ev.target !== b) return;      // a click that landed inside the panel
      closeModal();
    });
  });
  // Keyboard: a dialog that opens with focus still on the page behind it is a
  // dialog a keyboard user has to Tab *into* - and one that lets Tab walk back
  // out into the page behind it is a trap in the other direction. So the first
  // real control takes focus, and Tab cycles inside the panel: the close button,
  // the fields, Cancel and Save, and back to the start.
  // Everything focusable, preferring what is actually painted: a control behind
  // a hidden row is not a Tab stop. When nothing reports a layout (an engine or
  // a test DOM that does not paint), every control counts rather than none.
  const focusables = () => {
    const all = $$(
      'button:not([disabled]), [href], input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      form,
    );
    const shown = all.filter((el) => el.offsetParent !== null || typeof el.offsetParent === 'undefined');
    return shown.length ? shown : all;
  };
  const first = focusables()[0];
  if (first) {
    try { first.focus({ preventScroll: true }); } catch { /* older engines */ }
  }
  form.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) return;
    const head = list[0];
    const tail = list[list.length - 1];
    // Shift-Tab on the first control wraps to the last, Tab on the last wraps to
    // the first - the two ends where a browser would otherwise leave the panel.
    if (ev.shiftKey && (document.activeElement === head || !form.contains(document.activeElement))) {
      ev.preventDefault();
      tail.focus();
    } else if (!ev.shiftKey && document.activeElement === tail) {
      ev.preventDefault();
      head.focus();
    }
  });

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    // A second click while the first is still in flight used to post twice.
    // The server owns the order id, so "Create order" pressed twice really did
    // make two orders. One submit at a time, and the button says so.
    if (form.dataset.busy === '1') return;
    const data = Object.fromEntries(new FormData(form).entries());
    const btn = form.querySelector('button[type="submit"]');
    const label = btn ? btn.innerHTML : '';
    form.dataset.busy = '1';
    if (btn) { btn.disabled = true; btn.innerHTML = esc(opts.busyLabel || 'Saving…'); }
    try {
      await opts.onSubmit(data, form);
    } catch (err) {
      toast(err.message || 'Something went wrong', 'err');
    } finally {
      // The dialog may already be gone on success, so guard the button too.
      form.dataset.busy = '';
      if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; }
    }
  });
}

function field(label, name, value, type = 'text', extra = '') {
  return `<label class="field"><span>${esc(label)}</span>
    <input name="${name}" type="${type}" value="${esc(value)}" ${extra} /></label>`;
}

/**
 * Same rules as the server (auth.ts passwordScore), so the meter never says
 * "strong" about something the API will reject.
 */
function pwScore(pw) {
  const s = String(pw || '');
  if (!s) return 0;
  const WEAK = new Set(['password', 'password1', 'password123', 'passw0rd', '12345678', '1234567890',
    'qwerty123', 'admin123', 'welcome1', 'letmein1', 'changeme', 'solar1234']);
  if (WEAK.has(s.toLowerCase().trim())) return 1;
  let score = 0;
  if (s.length >= 8) score += 1;
  if (s.length >= 12) score += 1;
  if (s.length >= 16) score += 1;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(s)).length;
  if (classes >= 2) score += 1;
  return Math.min(4, score);
}

/** A password input with a live strength bar underneath. */
function pwField(label, name, extra = '', opts = {}) {
  // The bar count is part of the design, not an accident: the change-password
  // card shows four segments, the sign-up cards five. `tone` marks the meter
  // that paints its first segment red and the rest green, as the sketch does.
  const segs = Math.max(1, Math.min(6, Number(opts.segs) || 5));
  const tone = opts.segs ? ' data-tone-mode="1"' : '';
  const bars = Array.from({ length: segs }, () => '<i></i>').join('');
  return `<label class="field"><span>${esc(label)}</span>
    <span class="pw-wrap">
      <input name="${name}" type="password" autocomplete="new-password" data-pw-meter="${name}" ${extra} />
      <button type="button" class="pw-eye" data-act="pw-eye" title="View password" aria-label="View password">${icon('eye')}</button>
    </span>
    <div class="pw-meter" data-pw-bar="${name}" style="--pw-segs:${segs}"${tone} aria-hidden="true">${bars}</div>
    <small class="pw-hint" data-pw-hint="${name}"${tone}><span>At least 8 characters</span><em data-pw-word="${name}"></em></small>
  </label>`;
}

function wirePwMeters(root = document) {
  const WORDS = ['Too short', 'Weak', 'Fair', 'Good', 'Strong'];
  $$('[data-pw-meter]', root).forEach((input) => {
    const name = input.dataset.pwMeter;
    const bar = root.querySelector(`[data-pw-bar="${name}"]`);
    const hint = root.querySelector(`[data-pw-hint="${name}"]`);
    const paint = () => {
      const score = pwScore(input.value);
      if (bar) {
        bar.dataset.score = String(score);
        const segs = $$('i', bar);
        // Two readings, both of them the shop's: the older meters fill one step
        // ahead so a merely long enough password still shows something, and the
        // change-password meter fills exactly one segment per point - red first,
        // green after, grey for what is still missing.
        const filled = !input.value ? 0
          : (bar.dataset.toneMode === '1' ? Math.min(segs.length, score) : Math.min(5, score + 1));
        segs.forEach((seg, i) => {
          seg.classList.toggle('on', i < filled);
          if (!seg.dataset.tone) seg.dataset.tone = i === 0 ? 'w' : 'g';
        });
      }
      if (hint) {
        // The rule stays on the left and the verdict appears beside it:
        // "At least 8 characters · Strong", the way the card reads.
        const own = hint.querySelector('[data-pw-word]');
        if (own) {
          own.textContent = input.value ? (WORDS[score] || '') : '';
          own.dataset.score = String(score);
        } else {
          hint.textContent = input.value ? WORDS[score] || '' : 'At least 8 characters';
        }
        hint.dataset.score = String(score);
      }
      // The same reading, placed on the other side of the bar: the reset dialog
      // keeps "At least 8 characters" on the left as the rule and the word on
      // the right as the verdict.
      const word = root.querySelector(`[data-pw-word="${name}"]`);
      if (word) {
        word.textContent = input.value ? (WORDS[score] || '') : '';
        word.dataset.score = String(score);
      }
    };
    input.addEventListener('input', paint);
    paint();
  });
}

/* Who can own an order, as a suggestion list.
 *
 * Sales people first, because that is who normally owns an order - and the
 * management people after them, because management carries every department's
 * roles and often takes the order itself. A name is only a suggestion: the box
 * still takes a name that is not on the list, since a new joiner has to be able
 * to own an order before their account has caught up.
 */
function orderOwnerNames() {
  // The review card is also built before a snapshot has arrived (a file dropped
  // on a fresh tab), so a missing state is an empty list, not a crash.
  const state = S.d || {};
  const people = [...(state.users || []), ...(state.deptPeople || [])];
  const seen = new Set();
  const sales = [];
  const rest = [];
  for (const p of people) {
    const name = String((p && p.name) || '').trim();
    if (!name) continue;
    if (p.active === 0) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const dept = foldDeptUi(p.dept);
    if (dept === 'Sales') sales.push(name);
    else if (dept === 'Management') rest.push(name);
  }
  return [...sales.sort((a, b) => a.localeCompare(b)), ...rest.sort((a, b) => a.localeCompare(b))];
}

/* The input plus its datalist. Both live in the same markup, so the browser
 * offers names the moment the field is touched - no second request. */
function salesOwnerField(id, value) {
  const names = orderOwnerNames();
  return `<label class="field"><span>Sales owner</span>
    <input name="sales_owner" type="text" list="${id}" autocomplete="off"
      value="${esc(value || '')}" placeholder="Start typing a name" />
    <datalist id="${id}">${names.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
  </label>`;
}

// Order quantities are stored and planned in metric tonnes. The unit picker is
// an input convenience, not a second quantity: prices remain rupees per MT.
function orderQtyMt(raw, unit) {
  const text = String(raw ?? '').trim().replace(/,/g, '');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n) || (unit !== 'MT' && unit !== 'kg')) return null;
  return unit === 'kg' ? n / 1000 : n;
}

function orderQtyField(name, unitName, value, unit = 'MT', attrs = '') {
  return `<div class="order-qty" data-order-qty>
    <label class="field"><span>Quantity${name === 'mt' ? ' *' : ''}</span><input name="${esc(name)}" type="number" step="any" min="0" inputmode="decimal" value="${esc(value ?? '')}" ${attrs} data-order-qty-value /></label>
    <label class="field"><span>${name === 'mt' ? 'Unit' : 'Weight unit'}</span>${name === 'mt' ? '' : '<span class="order-unit-picker">'}<select name="${esc(unitName)}" data-order-qty-unit aria-label="${name === 'mt' ? 'Quantity unit' : 'Weight unit'}">
      ${unit === '' ? '<option value="" selected>Choose unit</option>' : ''}
      <option value="MT" ${unit === 'MT' ? 'selected' : ''}>${name === 'mt' ? 'MT (tonne)' : 'MT / tonne'}</option>
      <option value="kg" ${unit === 'kg' ? 'selected' : ''}>kg</option>
    </select>${name === 'mt' ? '' : '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="m5 8 5 5 5-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'}</label>
    ${name === 'mt' ? '<small data-order-qty-hint>1 MT = 1,000 kg · rate is per MT</small>' : ''}
  </div>`;
}

function paintOrderQty(root) {
  if (!root) return;
  const input = root.querySelector('[data-order-qty-value]');
  const unit = root.querySelector('[data-order-qty-unit]');
  const hint = root.querySelector('[data-order-qty-hint]');
  if (!input || !unit || !hint) return;
  const mt = orderQtyMt(input.value, unit.value);
  const conversion = mt !== null && unit.value === 'kg'
    ? `${mt} MT · rate is per MT`
    : '1 MT = 1,000 kg · rate is per MT';
  hint.textContent = conversion;
}

document.addEventListener('input', (ev) => {
  const root = ev.target.closest && ev.target.closest('[data-order-qty]');
  if (root) paintOrderQty(root);
});
document.addEventListener('change', (ev) => {
  const root = ev.target.closest && ev.target.closest('[data-order-qty]');
  if (root) paintOrderQty(root);
});

function selectField(label, name, value, options) {
  return `<label class="field"><span>${esc(label)}</span>
    <select name="${name}">${options.map(([v, l]) => opt(v, l, value)).join('')}</select></label>`;
}

function orderModal(existing) {
  const o = existing || {};
  if (existing && !canEditOrder(existing)) {
    toast('Only the person who created this order can edit it.', 'warn', 'View only');
    return;
  }
  const s = S.d.settings;
  const canEditDesign = !existing || !orderIsClosedOrComplete(existing);
  const body = `<div class="form-grid">
    ${field('Customer *', 'customer', o.customer)}
    ${field('Project / site', 'project', o.project)}
    ${field('OC / PO number', 'ref', o.ref, 'text', 'placeholder="OC/26-27/231"')}
    ${field('Structure type', 'structure_type', o.structure_type)}
    ${field('kWp', 'kwp', o.kwp, 'number', 'step="0.01" min="0"')}
    ${orderQtyField('mt', 'mt_unit', o.mt)}
    ${field('How many tables', 'tables', o.tables || 1, 'number', 'step="1" min="1" placeholder="1"')}
    ${canEditDesign ? designReadyField(o.design_ready) : ''}
    ${canEditDesign ? designersField(o) : ''}
    ${field('Rate ₹ per MT', 'rate', o.rate, 'number', 'step="0.01" min="0" placeholder="ex-works"')}
    ${field('GST %', 'gst', o.gst, 'number', 'step="0.01" min="0" max="50" placeholder="0 - 50"')}
    ${field('Grand total ₹ (as on document)', 'grand_total', o.grand_total, 'number', 'step="0.01" min="0" placeholder="Leave blank if unknown"')}
    ${selectField('Priority', 'priority', o.priority || 'Medium', [['High', 'High'], ['Medium', 'Medium'], ['Low', 'Low']])}
    ${field('PO date', 'po_date', o.po_date, 'date')}
    ${field('ERP confirmation date', 'conf_date', o.conf_date, 'date')}
    ${field('Customer due date', 'due_date', o.due_date, 'date')}
    ${salesOwnerField('pushOwnerList', o.sales_owner)}
    ${field('Design days override', 'o_des', o.o_des, 'number', `step="1" min="0" placeholder="${s.dur.des}"`)}
    ${field('Procurement days override', 'o_pro', o.o_pro, 'number', `step="1" min="0" placeholder="${s.dur.pro}"`)}
    ${field('Production days override', 'o_prd', o.o_prd, 'number', 'step="1" min="0" placeholder="auto"')}
    <label class="field wide"><span>Remarks</span><textarea name="remarks">${esc(o.remarks)}</textarea></label>
  </div>${existing ? documentValuesEditorHtml(o.document_values) : ''}`;

  modal({
    title: existing ? `Edit ${o.id}` : 'New order',
    sub: existing ? 'Changing any field re-plans every downstream date.' : 'The schedule is built from the confirmation date and the MT quantity.',
    body,
    submit: existing ? 'Save changes' : 'Create order',
    wide: true,
    async onSubmit(data, form) {
      if (!data.customer || !data.customer.trim()) throw new Error('Customer is required');
      const quantityMt = orderQtyMt(data.mt, data.mt_unit);
      if (quantityMt === null || quantityMt <= 0) throw new Error('Quantity must be a number greater than zero; select MT or kg');
      data.mt = quantityMt;
      delete data.mt_unit;
      // Blank is "not priced yet" and is allowed. A number that is not a price
      // is refused here rather than stored and printed on an invoice later.
      if (data.rate !== '' && data.rate !== undefined && !(Number(data.rate) >= 0)) {
        throw new Error('Rate must be a number of rupees per MT, or left blank');
      }
      if (data.grand_total !== '' && data.grand_total !== undefined && !(Number.isFinite(Number(data.grand_total)) && Number(data.grand_total) >= 0)) {
        throw new Error('Grand total must be a non-negative amount, or left blank');
      }
      if (data.gst !== '' && data.gst !== undefined && !(Number(data.gst) >= 0 && Number(data.gst) <= 50)) {
        throw new Error('GST must be between 0 and 50 percent, or left blank');
      }
      // The Design intake fields are absent from a terminal-order correction
      // form. Do not synthesize an empty designers list: that is itself a
      // workflow write and would block otherwise-permitted commercial fixes.
      const designReadyControl = form.querySelector('[data-pick="design_ready"]');
      if (designReadyControl) {
        const ready = String(data.design_ready || '') === 'yes';
        const designers = ready ? pickedDesigners(form) : [];
        if (ready && !designers.length) throw new Error('Tick the designers who made the drawing');
        data.designers = designers;
      }
      const sourceEditor = form.querySelector('[data-document-values]');
      if (sourceEditor) data.document_values = readDocumentValues(sourceEditor);
      // Move the screen before the network answers. An edit previews its new
      // values on the row; a new order cannot be invented (the server owns the
      // id and the derived dates), so it waits for the delta instead.
      const preview = existing ? optimistic(() => { previewPatch(o, data); }) : null;
      // An edit closes its dialog the moment the row is updated, and the request
      // lands behind it. A new order cannot: the id and the whole plan come from
      // the server, so that one keeps its dialog until the answer.
      if (existing) closeModal();
      try {
        const res = existing
          ? await apiWithDelta('/api/orders/' + encodeURIComponent(o.id), 'PATCH', data)
          : await apiWithDelta('/api/orders', 'POST', data);
        if (preview) preview.commit();
        apply(res);
        closeModal();
        render();
        toast(existing ? `Order ${o.id} updated` : `Order ${res.id || ''} created`, 'ok');
      } catch (e) {
        // Put the row back exactly as it was, so nothing on screen lies.
        if (preview) preview.rollback();
        throw e;
      }
    },
  });
  document.querySelector('#modalForm')?.addEventListener('click', documentValuesClick);
}

function dispatchModal(orderId) {
  const open = (S.d.orders || []).filter(dispatchEntryOrderAllowed);
  const body = `<div class="form-grid">
    ${selectField('Order *', 'order_id', orderId || '', open.map((o) => [o.id, `${o.id} - ${o.customer || ''} (${orderMt(o.mt)} MT)`]))}
    ${field('Batch / lot', 'batch', '')}
    ${field('Quantity MT *', 'qty', '', 'number', 'step="0.001" min="0"')}
    ${field('Planned date', 'pdate', S.d.today, 'date')}
    ${field('Actual date', 'adate', S.d.today, 'date')}
    ${field('Vehicle number', 'vehicle', '')}
    ${field('Transporter', 'transporter', '')}
    ${field('Invoice number', 'invoice', '')}
    ${field('E-way bill', 'eway', '')}
    ${field('LR / docket', 'lr', '')}
    ${field('QC reference', 'qc_ref', '')}
    <label class="field wide"><span>Remarks</span><textarea name="remarks"></textarea></label>
  </div>`;
  modal({
    title: 'Dispatch entry',
    sub: 'Record one vehicle / batch. Quantity counts against the order balance.',
    body,
    submit: 'Save dispatch',
    wide: true,
    async onSubmit(data) {
      if (!data.order_id) throw new Error('Pick an order');
      if (!data.qty || Number(data.qty) <= 0) throw new Error('Quantity must be greater than zero');
      const res = await apiWithDelta('/api/dispatches', 'POST', data);
      apply(res);
      closeModal();
      render();
      toast('Dispatch saved', 'ok');
    },
  });
}

function roleChoices(current) {
  // Owner is a role you can hand out - a plant has three or four people who own
  // the business, and locking the dropdown to one of them made the second owner
  // impossible to create. What keeps it safe is not hiding it: every grant of
  // Owner (or Admin) asks the person doing it for their own password, and the
  // server refuses to demote the last active one.
  const list = ['owner', 'admin', 'manager', 'editor', 'viewer'];
  if (current === 'owner') list.unshift('owner');
  for (const r of S.d.meta.customRoles || []) if (r !== 'owner' && !list.includes(r)) list.push(r);
  // An account that is already the owner does not put Owner back on the menu for
  // everybody else - that is the whole point of leaving it out above.
  for (const u of S.d.users || []) if (u.role && u.role !== 'owner' && !list.includes(u.role)) list.push(u.role);
  if (current && !list.includes(current)) list.push(current);
  return list;
}

function deptChoices(current) {
  // The eight, in the plant's order, plus any department actually in use and the
  // one this account already has (even if it is an old spelling). Admin and
  // Super Admin are authorities, never a department, so they are never offered.
  const list = (S.d.meta.depts || []).map((d) => foldDeptUi(d))
    .filter((d) => !/^(super[\s_-]*admin|admin)$/i.test(d))
    .filter((d, i, all) => all.findIndex((x) => x.toLowerCase() === d.toLowerCase()) === i);
  const mine = foldDeptUi(current);
  if (mine && !/^(super[\s_-]*admin|admin)$/i.test(mine)
    && !list.some((d) => d.toLowerCase() === mine.toLowerCase())) list.push(mine);
  return list;
}

/**
 * Every department a person works in, primary first.
 *
 * `dept` is the primary - the one the profile card shows - and `depts` is the
 * whole list. A person on two floors is one account, not two: the store keeper
 * who also runs dispatch shows up for both jobs.
 */
function deptListOf(o) {
  const out = [];
  // Read what is stored, all of it. An old account may still carry a department
  // called "Admin" from before roles did that job, and blanking it would make
  // the card claim the person has no department at all. What is *offered* and
  // what is *saved* is a different question - see deptChoices/deptsFromForm,
  // where the two authorities are refused.
  const push = (v) => {
    const d = foldDeptUi(v);
    if (!d) return;
    if (!out.some((x) => x.toLowerCase() === d.toLowerCase())) out.push(d);
  };
  push(o && o.dept);
  const raw = o && o.depts;
  if (Array.isArray(raw)) raw.forEach(push);
  else if (typeof raw === 'string' && raw.trim()) {
    const t = raw.trim();
    let parsed = null;
    if (t.startsWith('[')) { try { parsed = JSON.parse(t); } catch { parsed = null; } }
    if (Array.isArray(parsed)) parsed.forEach(push);
    else t.split(',').forEach(push);
  }
  return out;
}

/** The text a card shows for a department list: primary first, then the rest. */
function deptLineOf(o, sep = ' · ') {
  return deptListOf(o).join(sep);
}

/**
 * A person's departments the way a card should read them.
 *
 * "Production · Dispatch" on a card reads like one long job title, and on a
 * screen that is already grouped by department it is a second answer to a
 * question the page has answered. So: the department they are filed under in
 * plain words, every extra floor as a small chip beside it - "Production
 * [Dispatch]". `only` is for a screen that is already standing inside one
 * department: there, the card says that floor and nothing else.
 */
/**
 * Write a grant into the screen before the network hears about it.
 *
 * Access control is a screen of clicks, and a click that waits for a round trip
 * reads as a click that did nothing - which is exactly how a department got
 * added twice. The local settings and the account's own department list are
 * updated at once, the card is redrawn, and the save follows; if it fails the
 * caller puts the screen back and says why.
 */
function accessGrantLocal(sub, dept, keys) {
  const s0 = (S.d.settings = S.d.settings || {});
  const grants = { ...(s0.accessGrants || {}) };
  const mine = { ...(grants[sub] || {}) };
  mine[dept] = Array.isArray(keys) ? keys.slice() : [];
  grants[sub] = mine;
  s0.accessGrants = grants;
  // A granted floor is a floor they work, which is what assignment, the hand-over
  // alerts and the team list read - the server writes the same list in the same
  // save, so the screen and the account cannot disagree.
  S.d.users = (S.d.users || []).map((u) => {
    if (String(u.sub) !== String(sub)) return u;
    const list = deptListOf(u);
    if (list.some((d) => foldDeptUi(d).toLowerCase() === foldDeptUi(dept).toLowerCase())) return u;
    return { ...u, depts: JSON.stringify([...list, dept]) };
  });
  return grants;
}

/** The same, the other way: the grant and the department both leave at once. */
function accessGrantOffLocal(sub, dept) {
  const s0 = (S.d.settings = S.d.settings || {});
  const grants = { ...(s0.accessGrants || {}) };
  const mine = { ...(grants[sub] || {}) };
  for (const key of Object.keys(mine)) {
    if (foldDeptUi(key).toLowerCase() === foldDeptUi(dept).toLowerCase()) delete mine[key];
  }
  if (Object.keys(mine).length) grants[sub] = mine;
  else delete grants[sub];
  s0.accessGrants = grants;
  S.d.users = (S.d.users || []).map((u) => (String(u.sub) === String(sub)
    ? { ...u, depts: JSON.stringify(deptListOf(u).filter((d) => foldDeptUi(d).toLowerCase() !== foldDeptUi(dept).toLowerCase())) }
    : u));
  return grants;
}

/** People who exist but have never been told: one mail each, and none twice. */
function welcomeOwed() {
  return (S.d.users || []).filter((u) => u.welcome_pending && u.email && u.active);
}

/** The people whose welcome was put off with "Send it later". */
function welcomeHeldSet() {
  const held = ((S.d.settings || {}).notify || {}).welcomeHold;
  return new Set(Array.isArray(held) ? held.map(String) : []);
}

/** Departments somebody has been given besides their own (see Access control). */
function grantDeptsOf(o) {
  const own = foldDeptUi(o && o.dept).toLowerCase();
  return deptListOf(o).filter((d) => foldDeptUi(d).toLowerCase() !== own);
}

function deptTagsOf(o, only = null) {
  if (only) return esc(only);
  const list = deptListOf(o);
  if (!list.length) return '';
  return `<span class="dept-tags"><span class="dept-main">${esc(list[0])}</span>`
    + list.slice(1).map((d) => `<span class="dept-chip">${esc(d)}</span>`).join('') + '</span>';
}

/**
 * The departments a person's own card shows.
 *
 * Everything they work, unless Access control was used to name the few that
 * belong on the card - a Management person who covers four floors reads better
 * as "Management" with the two they are actually known for beside it.
 */
function profileDeptsOf(o) {
  const list = deptListOf(o);
  if (!list.length) return [];
  const ask = ((S.d.settings || {}).profileDepts || {})[o && o.sub];
  if (!Array.isArray(ask) || !ask.length) return list;
  const keep = list.filter((d) => ask.some((x) => foldDeptUi(x).toLowerCase() === foldDeptUi(d).toLowerCase()));
  return keep.length ? keep : list;
}

/** The same markup as deptTagsOf, for the few the card shows. */
function profileDeptTagsOf(o) {
  const list = profileDeptsOf(o);
  if (!list.length) return '';
  return `<span class="dept-tags"><span class="dept-main">${esc(list[0])}</span>`
    + list.slice(1).map((d) => `<span class="dept-chip">${esc(d)}</span>`).join('') + '</span>';
}

/** Parse what the picker put in the form, keeping the order it was picked in. */
function deptsFromForm(data) {
  let list = [];
  try {
    const parsed = JSON.parse(String((data && data.depts) || '[]'));
    if (Array.isArray(parsed)) list = parsed;
  } catch { list = []; }
  const out = [];
  for (const v of list) {
    const d = foldDeptUi(String(v || '').trim());
    if (!d) continue;
    if (/^(super[\s_-]*admin|admin)$/i.test(d)) continue;
    if (!out.some((x) => x.toLowerCase() === d.toLowerCase())) out.push(d);
  }
  if (!out.length && data && data.dept) {
    const one = foldDeptUi(String(data.dept).trim());
    if (one) out.push(one);
  }
  return out;
}

/**
 * Pick the departments a person covers.
 *
 * A dropdown of chips rather than a multi-select box: the order is the point -
 * the first pick is the primary, the one on the card - and a native multiple
 * select hides the order behind a scroll. Chips can be removed one at a time,
 * every pick is visible, and a department typed by hand (Planning, Fabrication)
 * behaves exactly like one of the eight.
 */
/**
 * The department field: one department, and only one.
 *
 * A person sits in one department - that is what the team list, the hand-over
 * alerts and the assignment rules are about. A second department is not a second
 * home, it is work somebody has been handed, so it is given in Access control,
 * on that person, one floor at a time. The field says so rather than offering a
 * list the rest of the app would have to guess about.
 */
function deptPickerHtml(list, opts = {}) {
  const first = Array.isArray(list) ? (list[0] || '') : (list || '');
  const value = foldDeptUi(first) || '';
  const choices = deptChoices();
  const known = choices.some((d) => d.toLowerCase() === value.toLowerCase());
  const custom = value && !known ? value : '';
  const hint = opts.hint || 'Where this person sits. Another department they look after is given to them in Access control, on their name.';
  return `<label class="field wide dept-single" data-dept-single data-value="${esc(value)}">
    <span>Department</span>
    <select name="dept" data-dept-pick aria-label="Department">
      <option value="">- none -</option>
      ${choices.map((d) => `<option value="${esc(d)}"${d.toLowerCase() === value.toLowerCase() ? ' selected' : ''}>${esc(d)}</option>`).join('')}
      <option value="__custom__"${custom ? ' selected' : ''}>+ Custom department...</option>
    </select>
    <input class="role-input" data-dept-custom maxlength="40" autocomplete="off"
      placeholder="Department name" value="${esc(custom)}"${custom ? '' : ' hidden'} />
    <input type="hidden" name="depts" value="${esc(JSON.stringify(value ? [value] : []))}" />
    <small class="sub-line" data-dept-hint data-default="${esc(hint)}">${esc(hint)}</small>
  </label>`;
}

/**
 * Keep the hidden list in step with the field, so every save path reads one
 * shape: one department, or none.
 */
function wireDeptPickers(root = document) {
  $$('[data-dept-single]', root).forEach((box) => {
    if (box.dataset.wired === '1') return;
    box.dataset.wired = '1';
    const sel = box.querySelector('[data-dept-pick]');
    const custom = box.querySelector('[data-dept-custom]');
    const hint = box.querySelector('[data-dept-hint]');
    const hidden = box.querySelector('input[name="depts"]');
    const paint = () => {
      const typed = String((custom && custom.value) || '').trim();
      const picked = String((sel && sel.value) || '');
      const folded = foldDeptUi(picked === '__custom__' ? typed : picked) || '';
      // Admin and Super Admin are authorities, never a place: typed in, they are
      // refused here, and the Worker refuses them again on the way in.
      const role = /^(super[\s_-]*admin|admin)$/i.test(folded);
      const value = role ? '' : folded;
      if (custom) custom.hidden = picked !== '__custom__';
      if (hidden) hidden.value = JSON.stringify(value ? [value] : []);
      box.dataset.value = value;
      if (hint) {
        hint.textContent = role
          ? 'Admin and Super Admin are roles, not departments - pick another one.'
          : (hint.dataset.default || '');
        hint.classList.toggle('is-bad', role);
      }
    };
    if (sel) sel.addEventListener('change', paint);
    if (custom) custom.addEventListener('input', paint);
    paint();
  });
}

function addUserModal() {
  const body = `<div class="form-grid">
    ${field('Full name', 'name', '')}
    ${field('Email *', 'email', '', 'email', 'required')}
    ${field('Mobile', 'phone', '', 'tel', 'autocomplete="tel"')}
    <label class="field"><span>Role</span>
      <select name="role" data-pick="role">
        ${roleChoices().map((r) => `<option value="${esc(r)}"${r === 'viewer' ? ' selected' : ''}>${esc(roleOptionLabel(r))}</option>`).join('')}
        <option value="__custom__">+ Custom role…</option>
      </select>
    </label>
    <label class="field" data-custom-for="role" hidden><span>Custom role title</span>
      <input name="role_custom" autocomplete="off" placeholder="e.g. Store Keeper" />
    </label>
    <div class="field wide"><span>Departments</span></div>
    ${deptPickerHtml([])}
    <p class="sub-line wide" style="margin:0">An <strong>Owner</strong> or an <strong>Admin</strong> can open every part of the workspace. For anybody else, what they may do is ticked by hand in <strong>Access control</strong>, under Settings &rarr; People. Creating an Admin or an Owner asks for <strong>your own password</strong>.</p>
    <label class="field wide"><span>Password</span>
      <input name="password" value="User@123" autocomplete="new-password" spellcheck="false"
             data-auto-pw-input placeholder="Amit@123" />
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Starts as the office rule - <b>first name, capital letter, @123</b>: <b>Amit@123</b> for Amit Pawar, <b>Ktm@123</b> for ktm.
    It follows the name as you type, and you can type your own instead (8 characters or more). What is here is set on the account and printed in the welcome mail, so the person can sign in with it straight away.</p>`;

  modal({
    title: 'Add user',
    sub: 'Accounts are created in Administration.',
    body,
    submit: 'Create account',
    wide: true,
    async onSubmit(data) {
      if (!data.email) throw new Error('An email address is required');
      const role = data.role === '__custom__' ? String(data.role_custom || '').trim() : data.role;
      const depts = deptsFromForm(data);
      const dept = depts[0] || '';
      if (!role) throw new Error('Type a role name');
      // An account created with the keys in its hand is the same promotion as one
      // moved into them later, and the server asks the actor for their password
      // either way.
      const grantsKeys = role === 'admin' || role === 'owner';
      let confirmPw = null;
      if (grantsKeys) {
        const asked = await askPromotionPassword(role === 'owner' ? 'the Owner' : 'an Admin');
        if (asked.cancelled) return;
        confirmPw = asked.confirm;
      }
      // The field starts on the office rule, and the rule is the server's job:
      // it derives the same word and sets it as the welcome goes. So the rule's
      // own word is not sent - a short first name makes a short password ("Jo@123"),
      // and a *typed* password has to be eight characters. Sending the rule's word
      // back would have the API check it as if somebody had invented it and refuse
      // a name it would otherwise accept. Only a password somebody typed travels.
      const { password: shownPw, ...rest } = data;
      const rule = standardPassword(data.name, data.email);
      const typedPw = String(shownPw || '').trim();
      const chosenPw = typedPw && typedPw !== rule ? typedPw : '';
      if (chosenPw && chosenPw.length < 8) throw new Error('A password needs at least 8 characters');
      const res = await apiWithDelta('/api/users', 'POST', {
        ...rest, role, dept, depts,
        ...(chosenPw ? { password: chosenPw } : {}),
        ...(confirmPw ? { confirm: confirmPw } : {}),
      });
      const held = res.held === true;
      patchUserLocal(res.user);
      apply(res);
      closeModal();
      render();
      // Two short lines beat one long sentence inside a card: who, and what
      // happened to their mail.
      toast(`${res.user?.name || data.email} \u00b7 ${roleLabel(role)}`
        + (res.held ? ' - welcome mail held, send it from Users' : ''), 'ok',
        res.held ? 'Added, mail held' : 'User added');
    },
  });
}

/**
 * The departments behind one row of Users & roles.
 *
 * Same picker as Add user, so a person's list is edited the same way it is
 * created: order is the point (first = primary), any name can be typed, and
 * Admin/Super Admin are not offered at all.
 */
function userDeptsModal(sub, name) {
  const u = (S.d.users || []).find((x) => String(x.sub) === String(sub)) || { sub, name };
  const list = deptListOf(u);
  const extra = grantDeptsOf(u);
  const body = `<div class="form-grid">
    ${deptPickerHtml(list, { hint: 'Where this person sits. Changing it moves them, and their access follows the new department.' })}
  </div>
  ${extra.length ? `<p class="sub-line" style="margin-top:10px">Also given to them in <b>Access control</b>: ${extra.map((d) => `<span class="dept-chip">${esc(d)}</span>`).join(' ')} - those are handed back there, not here.</p>` : ''}`;
  modal({
    title: 'Department',
    sub: name || u.name || u.email || 'This person',
    body,
    submit: 'Save department',
    wide: true,
    async onSubmit(data) {
      const depts = deptsFromForm(data);
      const primary = depts[0] || null;
      // The departments this person was given stay: this field is their place,
      // not their whole list.
      const all = primary ? [primary, ...grantDeptsOf(u).filter((d) => d.toLowerCase() !== primary.toLowerCase())] : grantDeptsOf(u);
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH',
        { dept: primary, depts: all });
      patchUserLocal(res.user);
      apply(res);
      closeModal();
      render();
      toast(primary ? `Department: ${primary}` : 'Department cleared', 'ok');
    },
  });
}

function customRoleModal(sub, name, current) {
  const presetNames = ['admin', 'manager', 'editor', 'viewer', 'owner'];
  const seed = current && !presetNames.includes(current.toLowerCase()) ? current : '';
  const body = `<div class="form-grid">
    <label class="field wide"><span>Role name *</span>
      <input name="role" value="${esc(seed)}" list="roleIdeas" autocomplete="off" placeholder="e.g. Store Keeper" required />
      <datalist id="roleIdeas">
        <option value="Store Keeper"></option>
        <option value="Dispatch Lead"></option>
        <option value="QC Engineer"></option>
        <option value="Purchase Lead"></option>
        <option value="Project Coordinator"></option>
      </datalist>
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Type any job title - it is saved exactly as written and shown across the app. Access is Editor-level inside the person's department.
    <b>Owner</b> and <b>Admin</b> are real roles: typing one here grants it, and asks for your own password first.</p>`;

  modal({
    title: `Custom role - ${name || 'user'}`,
    sub: 'Free text. Admin and Viewer keep their own rules.',
    body,
    submit: 'Apply role',
    async onSubmit(data) {
      const role = String(data.role || '').trim();
      if (!role) throw new Error('Type a role name');
      // Owner written here is the same promotion the Role list does, so it takes
      // the same password: "That name is reserved" was a dead end, not a rule.
      if (role.toLowerCase() === 'owner') {
        const asked = await askPromotionPassword('the Owner');
        if (asked.cancelled) return;
        const owner = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH',
          { role: 'owner', confirm: asked.confirm });
        apply(owner);
        closeModal();
        render();
        toast(`Role set to ${roleLabel('owner')}`, 'ok');
        return;
      }
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH', { role });
      apply(res);
      closeModal();
      render();
      toast(`Role set to ${role}`, 'ok');
    },
  });
}

async function addAccessRole(name) {
  const role = String(name || '').trim();
  if (!role) throw new Error('Type a role name');
  if (!/^[A-Za-z][A-Za-z0-9 &/._-]{0,39}$/.test(role)) throw new Error('Use letters, digits, spaces or & / . _ -');
  if (role.toLowerCase() === 'owner') throw new Error('Admin is reserved');
  const access = { ...(S.d.settings.access || {}) };
  if (access[role]) throw new Error(`"${role}" is already in the matrix`);
  access[role] = [];
  const res = await apiWithDelta('/api/settings', 'PUT', { ...S.d.settings, access });
  apply(res);
  toast(`Custom role ${role} added - tick its access, then save`, 'ok');
}

function accessRoleModal() {
  const body = `<div class="form-grid">
    <label class="field wide"><span>Role name *</span>
      <input name="role" autocomplete="off" placeholder="e.g. Store Keeper" required />
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Adds a row below Viewer in the matrix. Give it any ticks you want - it then applies to every account with that role.</p>`;
  modal({
    title: 'Add custom role to the matrix',
    sub: 'Type any job title and tick what it may do.',
    body,
    submit: 'Add role',
    async onSubmit(data) {
      await addAccessRole(data.role);
      closeModal();
      render();
    },
  });
}

/* ── floating AI assistant ─────────────────────────────────── */
const AI = { log: [], busy: false, pending: null };

/** Screens the assistant can open without touching the database. */
const AI_NEEDS_CONFIRM = /^(delete_|update_user$|update_order$|update_enquiry$)/;

const AI_NAV = {
  open: (p) => {
    const id = p.order_id || p.id;
    if (!id) return;
    location.hash = '#/orders';
    setTimeout(() => openDrawer(id), 160);
  },
  goto: (p) => {
    const page = String(p.page || 'dashboard').toLowerCase().replace(/^#?\/?/, '');
    location.hash = '#/' + (page || 'dashboard');
  },
};

function renderAi() {
  const log = $('#aiLog');
  if (!log) return;
  const me = (S.d && S.d.me) || {};
  if (!AI.log.length) {
    const person = String(me.name || me.email || 'there').trim();
    AI.log.push({
      role: 'assistant',
      content: `Hi ${person} - I'm the ARS software assistant. Ask me about an order, a delay, an approval, anyone's workload, who did what today, an enquiry or the pipeline, or anything about solar and structures. To get something done ("open this order", "add an enquiry", "mark design done", "give the design to Rushikesh"), just say it and I'll do it.`,
    });
  }
  const off = !(S.d && S.d.meta && S.d.meta.aiConfigured);
  log.innerHTML = (off
    ? '<div class="ai-note">The assistant key is not set on the Worker yet. Everything else in the software works; add OPENAI_API_KEY to switch this on.</div>'
    : '')     + AI.log.map((m) => `<div class="ai-msg ${m.role}${m.error ? ' err' : ''}">${esc(m.content).replace(/\n/g, '<br>')}</div>`).join('')
    + (AI.pending ? `<div class="ai-ask">
        <b>${esc(AI.pending.desc || AI.pending.act)}</b>
        <div class="ai-ask-btns">
          <button type="button" class="btn primary small" data-act="ai-confirm">Yes, do it</button>
          <button type="button" class="btn ghost small" data-act="ai-cancel">Cancel</button>
        </div>
      </div>` : '')
    + (AI.busy ? `<div class="ai-msg assistant typing"><span class="ai-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(AI.note || 'Thinking')}</span></div>` : '')
    + (AI.log.length === 1 && !AI.busy && !AI.pending ? `<div class="ai-chips">${aiStarters().map((q) => `<button type="button" class="ai-chip" data-act="ai-ask" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>` : '');
  log.scrollTop = log.scrollHeight;
}

/** Run one step the model asked for, and say what happened. */
async function aiRunStep(step) {
  AI.busy = true;
  renderAi();
  try {
    const res = await apiWithDelta('/api/ai/act', 'POST', step, { timeout: 60000 });
    apply(res);
    if (/_enquiry$/.test(String(step.act))) loadSales(true);   // the Sales screen reads its own list
    render();
    if (res && res.needs_confirm) {
      AI.log.push({ role: 'assistant', content: '⚠️ ' + (res.preview || 'That needs a confirmation first.'), error: true });
    } else if (res && res.ok === false) {
      AI.log.push({ role: 'assistant', content: '❌ ' + (step.desc || step.act) + ' - nothing was done' + (res.id ? ' (' + res.id + ' not found)' : ''), error: true });
    } else if (step.act === 'import_orders' && res && Array.isArray(res.created)) {
      const bad = Array.isArray(res.failed) ? res.failed : [];
      AI.log.push({ role: 'assistant', content: `✅ ${res.created.length} order(s) added` + (bad.length ? ` · ${bad.length} not added: ` + bad.slice(0, 3).map((f) => `#${f.at}${f.customer ? ' ' + f.customer : ''} (${f.error})`).join('; ') : ''), error: !res.created.length && bad.length > 0 });
    } else {
      AI.log.push({ role: 'assistant', content: `✅ ${step.desc || step.act}${res && res.id ? ' · ' + res.id : ''}` });
    }
  } catch (e) {
    AI.log.push({ role: 'assistant', content: '❌ ' + (e.message || 'That did not work'), error: true });
  } finally {
    AI.busy = false;
    renderAi();
  }
}

/**
 * Do what was asked, in order.
 *
 * Navigation happens in the browser; anything that deletes asks once, because a
 * chat line is easy to mistype and an order is not easy to get back. Everything
 * else runs straight away - an assistant that asks "shall I?" for every step is
 * a slower form, not an agent.
 */
async function aiRunActions(list) {
  for (const step of list) {
    if (!step || !step.act) continue;
    const nav = AI_NAV[step.act];
    if (nav) {
      nav(step.params || {});
      AI.log.push({ role: 'assistant', content: '✅ ' + (step.desc || step.act) });
      renderAi();
      continue;
    }
    // A delete cannot be undone, and an update can overwrite a field somebody
    // spent time typing. Those ask once; creating and opening do not.
    if (AI_NEEDS_CONFIRM.test(step.act)) {
      AI.pending = step;
      renderAi();
      return;
    }
    await aiRunStep(step);
  }
  renderAi();
}

/** A bare 502/503/504 (no message of ours) or a dropped connection is a hiccup, not an answer. */
function aiTransient(e) {
  if (!e) return false;
  const s = Number(e.status);
  return (!e.code && (s === 502 || s === 503 || s === 504)) || e.name === 'TypeError';
}
/** What to say when the assistant could not answer: our own messages as they are, a sentence for anything else. */
function aiErrorText(e) {
  const s = Number(e && e.status);
  if (e && e.code) return e.message || 'The assistant is unavailable.';
  if (e && e.name === 'TypeError') return 'No connection to the server. Check the network and send it again.';
  if (s >= 500) return `The assistant is not reachable just now (${s}). Your question is back in the box - send it again in a minute.`;
  return (e && e.message) || 'The assistant is unavailable.';
}
/** A few questions worth asking, so an empty chat shows what it can do. Enquiry ones only for people who work in Sales. */
function aiStarters() {
  const q = ['Which orders are late?', 'Who did what today?'];
  if (cap('lead')) q.push('How many enquiries are open?', 'Which follow-ups are overdue?', 'What is the open pipeline worth?');
  return q.slice(0, 4);
}

async function sendAi(text) {
  const msg = String(text || '').trim();
  if (!msg || AI.busy) return;
  AI.log.push({ role: 'user', content: msg });
  AI.busy = true;
  renderAi();
  const input = $('#aiInput');
  if (input) input.value = '';
  let reply = '';
  let action = null;
  try {
    // The Worker caps itself at two short attempts, so the client's deadline only
    // has to be longer than the worst case - not long enough to sit on a spinner
    // for two minutes if the network itself stalls.
    const ask = () => apiWithDelta('/api/ai/chat', 'POST', { message: msg, history: AI.log.slice(-9, -1) }, { timeout: 45000 });
    let res;
    try {
      res = await ask();
    } catch (e) {
      if (!aiTransient(e)) throw e;
      // Nothing was done on the first try (the Worker only answers, the browser acts), so asking again is safe.
      AI.note = 'The server hiccuped - trying once more\u2026';
      renderAi();
      await new Promise((r) => setTimeout(r, 1600));
      AI.note = '';
      res = await ask();
    }
    reply = String((res && res.reply) || '');
    action = (res && res.action) || null;
  } catch (e) {
    AI.log.push({ role: 'assistant', content: aiErrorText(e), error: true });
    if (input && !input.value) input.value = msg;   // the question is not lost
  } finally {
    AI.note = '';
    AI.busy = false;
  }
  if (!action) {
    if (reply) AI.log.push({ role: 'assistant', content: reply });
    renderAi();
    return;
  }
  const list = action.actions || (action.act ? [action] : []);
  AI.log.push({ role: 'assistant', content: reply || (list[0] && list[0].desc) || 'On it.' });
  renderAi();
  await aiRunActions(list);
}

function wireAi() {
  const form = $('#aiForm');
  if (!form) return;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#aiInput');
    sendAi(input ? input.value : '');
  });
  renderAi();
}

function requestAccessModal() {
  const me = S.d.me;
  const ideas = [...new Set([...FULL_ROLES.filter((r) => r !== 'owner'), 'editor', 'viewer', ...(S.d.meta.customRoles || [])])];
  const body = `<div class="form-grid">
    <label class="field"><span>Role you need</span>
      <select name="role" data-pick="role">
        <option value="">- keep current -</option>
        ${ideas.map((r) => `<option value="${esc(roleLabel(r))}">${esc(roleLabel(r))}</option>`).join('')}
        <option value="__custom__">+ Custom role…</option>
      </select>
    </label>
    <label class="field" data-custom-for="role" hidden><span>Custom role title</span>
      <input name="role_custom" autocomplete="off" placeholder="e.g. Store Keeper" />
    </label>
    <label class="field"><span>Department</span>
      <select name="dept" data-pick="dept">
        <option value="">- keep current -</option>
        ${deptChoices(me.dept).map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join('')}
        <option value="__custom__">+ Custom department…</option>
      </select>
    </label>
    <label class="field" data-custom-for="dept" hidden><span>Custom department name</span>
      <input name="dept_custom" autocomplete="off" placeholder="e.g. Fabrication" />
    </label>
    <label class="field wide"><span>What do you need to do?</span>
      <textarea name="note" placeholder="e.g. I mark material receipts for Stores"></textarea>
    </label>
  </div>
  <p class="sub-line" style="margin-top:10px">Signed in as <strong>${esc(me.name || me.email || '')}</strong> · ${esc(roleLabel(me.role))}${me.dept ? ' · ' + esc(me.dept) : ''}. An Admin or Manager sees this in Notifications and Users &amp; roles; your access changes the moment they approve.</p>`;

  modal({
    title: 'Request access',
    sub: 'Ask for the role or department you are missing.',
    body,
    submit: 'Send request',
    wide: true,
    async onSubmit(data) {
      const role = data.role === '__custom__' ? String(data.role_custom || '').trim() : String(data.role || '').trim();
      const dept = data.dept === '__custom__' ? String(data.dept_custom || '').trim() : String(data.dept || '').trim();
      if (!role && !dept) throw new Error('Pick a role or a department');
      const res = await apiWithDelta('/api/access-requests', 'POST', { role, dept, note: data.note });
      apply(res);
      closeModal();
      render();
      toast('Request sent to the office', 'ok');
    },
  });
}

function resetPasswordModal(sub, name) {
  const body = `<div class="form-grid">
    ${pwField('Change password', 'password', 'required minlength="8" autocomplete="new-password" autofocus')}
  </div>
  <p class="sub-line" style="margin-top:10px">Type the new password for <strong>${esc(name)}</strong>. Use the eye to read it back before you save, so you can hand over exactly what you typed. Their other devices are signed out, so the change takes effect everywhere.</p>`;
  modal({
    title: `Change password - ${name}`,
    sub: 'Pick a new password, view it with the eye, then save.',
    body,
    submit: 'Save password',
    async onSubmit(data) {
      if (!data.password || data.password.length < 8) throw new Error('Password must be at least 8 characters');
      const res = await apiWithDelta('/api/users/' + encodeURIComponent(sub), 'PATCH', { password: data.password });
      apply(res);
      closeModal();
      render();
      toast('Password changed - their other devices are signed out', 'ok');
    },
  });
}


function customerModal(existing) {
  const c = existing || {};
  const body = `
    <div class="form-grid">
      ${field('Customer name *', 'name', c.name || '', 'text', 'required maxlength="160"')}
      ${field('Contact person', 'contact', c.contact || '')}
      ${field('Phone', 'phone', c.phone || '', 'tel')}
      ${field('Email', 'email', c.email || '', 'email')}
      ${field('GSTIN', 'gstin', c.gstin || '', 'text', 'maxlength="20"')}
      ${field('City', 'city', c.city || '')}
      ${field('State', 'state', c.state || '')}
      ${field('PIN', 'pincode', c.pincode || '', 'text', 'maxlength="10"')}
    </div>
    <label class="field"><span>Address</span>
      <textarea name="address" rows="2">${esc(c.address || '')}</textarea></label>
    <label class="field"><span>Notes</span>
      <textarea name="notes" rows="2" placeholder="Payment terms, relationship history, anything the team should know">${esc(c.notes || '')}</textarea></label>
    ${existing ? `<label class="inline" style="margin-top:4px">
      <input type="checkbox" name="active" ${c.active ? 'checked' : ''} /> <span class="sub-line" style="margin:0">Active (unticked keeps the record but hides it from new orders)</span>
    </label>` : ''}`;
  modal({
    title: existing ? `Edit ${c.name}` : 'New customer',
    sub: existing ? 'Contact details, billing address and notes.' : 'The master record every order can draw its details from.',
    body,
    submit: existing ? 'Save customer' : 'Add customer',
    async onSubmit(data) {
      // The same refusal as the letterhead: a GSTIN that is not one is caught
      // here, in words, because the server would only blank it.
      const gstApi = String(data.gstin || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
      if (gstApi && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstApi)) {
        throw new Error('That GSTIN is not 15 characters in the GST shape (27ABCDE1234F1Z5)');
      }
      data = { ...data, gstin: gstApi };
      const payload = { ...data, active: existing ? (data.active ? 1 : 0) : 1 };
      const res = existing
        ? await apiWithDelta('/api/customers/' + encodeURIComponent(c.id), 'PATCH', payload)
        : await apiWithDelta('/api/customers', 'POST', payload);
      S.customers.rows = res.customers;
      if (res.missing) S.customers.missing = res.missing;
      closeModal();
      render();
      toast(existing ? 'Customer updated' : 'Customer added', 'ok');
    },
  });
}

function tagModal(orderId) {
  const o = S.d.orders.find((x) => x.id === orderId);
  if (!o) return;
  const current = (o.tags || []).join(', ');
  const known = (S.d.tags || []).map((t) => t.tag);
  const body = `
    ${field('Tags (comma separated)', 'tags', current, 'text', 'maxlength="160" placeholder="urgent, rework, hold"')}
    <p class="sub-line">Up to 8 tags, 24 characters each. Tags are filterable and appear on the order row.</p>
    ${known.length ? `<div class="inline" style="margin-top:10px">${known.map((t) => `<button type="button" class="tag" data-tag-pick="${esc(t)}">${esc(t)}</button>`).join('')}</div>` : ''}`;
  modal({
    title: `Tags - ${o.customer || o.id}`,
    sub: 'A fast way to group orders that need the same attention.',
    body,
    submit: 'Save tags',
    async onSubmit(data) {
      const tags = String(data.tags || '').split(',').map((t) => t.trim()).filter(Boolean);
      const res = await apiWithDelta('/api/orders/' + encodeURIComponent(o.id) + '/tags', 'PUT', { tags });
      apply(res);
      closeModal();
      render();
      toast('Tags saved', 'ok');
    },
  });
  $$('[data-tag-pick]', $('#modal')).forEach((b) => {
    b.addEventListener('click', () => {
      const input = $('[name=tags]', $('#modal'));
      const list = input.value.split(',').map((t) => t.trim()).filter(Boolean);
      if (!list.includes(b.dataset.tagPick)) list.push(b.dataset.tagPick);
      input.value = list.join(', ');
    });
  });
}

